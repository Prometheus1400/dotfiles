# agents: a small in-process subagent extension

Replaces the `pi-subagents` package (nicobailon) with a small extension we own. It ships a general-purpose `delegate` and supports additional agents defined in Markdown, while keeping background delegation, a child-to-parent supervisor channel, and steering.

## Scope

**In v1**

- A built-in general-purpose `delegate`, plus named agents defined in user or project Markdown files, with per-agent denylists for tools, MCP servers, and skills.
- Background by default, with an opt-in foreground (blocking) mode.
- `contact_supervisor`: a child asks a question and blocks until the parent model answers.
- Steer and stop a running child. Resume a finished one.
- Passive live agent activity above the editor, plus a standalone shared work dock below it.
- A maximum nesting depth.
- Children start with only the task, not a fork of the parent conversation.

**Out of v1**

Workflows or a scripting DSL, worktree isolation, forking the parent conversation, persisting runs across a parent restart, and missions, lanes, gates, and scheduling.

## Shape

```mermaid
flowchart LR
  P[Parent session] -- agent / agent_status / agent_message / agent_stop / agent_reply --> X[extension: registry]
  X -- createAgentSession --> C1[Child depth 1]
  C1 -- agent (if depth < max) --> C2[Child depth 2]
  C1 & C2 -- contact_supervisor --> X
  X -- question / completion message --> P
  X -- live activity --> A[Agents widget above editor]
  X -- agent status --> W[Work dock below editor]
  PS[pi-processes] -- process status --> W
```

Children are SDK sessions (`createAgentSession` with an in-memory `SessionManager`) in the parent's process. One in-memory registry, `Map<RunId, Run>`, holds every run.

Running in process makes the supervisor channel and the live widget cheap, because the parent can await a child's promise and read its session directly. The cost is that children die with the parent and share its event loop. That fits delegation from an attended terminal. Work that has to outlive the session is out of scope.

## Tools

| Tool | Available to | Behavior |
|---|---|---|
| `agent {task, label, agent = "delegate", model?, thinking?, cwd?, background = true}` | Parent, and children while `depth < maxDepth` | Launches the named agent. Background returns an id; a completion message wakes the parent later. Foreground returns the final answer. |
| `agent_status {id, includeOutput?}` | The run's spawner | Reads the current state, active tools, elapsed time, and optionally a bounded output preview. Does not interrupt the run. |
| `agent_message {id, message}` | The run's spawner | Running: steer. Finished: resume with a new prompt, keeping its context. |
| `agent_stop {id}` | The run's spawner | Aborts the run and every descendant. |
| `agent_reply {questionId, answer}` | Root parent | Unblocks a pending `contact_supervisor`. |
| `contact_supervisor {question, context?}` | Children | Blocks until answered, or until the run is stopped. |

- `task`: the assignment for this run. It becomes the child's first user message, so include any context or constraints it needs from the parent conversation.
- `label`: a short display name for this run, shown in the widgets and `/agents`. It is not sent to the child model. The opaque run ID returned by `agent` is for follow-up tools, not a display name. Show it in run details for copy/paste, not in activity rows. Duplicate labels remain separate runs.

For example, `agent({ agent: "reviewer", label: "audit migrations", task: "Review the current branch's database migrations against main. Flag changes that break compatibility with the current release." })`.

Child tools are subject to the selected agent's denylist and any restrictions inherited from its spawner.

Supervisor questions go to the root session, labeled with the run chain and a question ID. If the root is idle, the question starts a turn; if busy, it arrives after the current batch of tool calls. The root model answers directly or asks the user with `ask_user_question` and relays the answer through `agent_reply`. There is no separate supervisor editor.

If the root is blocked on a foreground `agent` call, no run can reach the supervisor. In that case `contact_supervisor` returns an immediate error, and the child reports the blocker; use background mode for tasks that may need a decision. This also applies to descendants of the foreground run.

## State

The run's status decides which operations are valid, so `Run` is a discriminated union, and invalid transitions fail to type-check:

```ts
type RunBase = { id: RunId; label: string; depth: number; parentId?: RunId; startedAt: number };

type Run =
  | (RunBase & { status: "running"; session: AgentSession; activity: string })
  | (RunBase & { status: "waiting"; session: AgentSession; question: { id: QuestionId; text: string }; answer: (text: string) => void })
  | (RunBase & { status: "done"; session: AgentSession; result: string; usage: Usage })
  | (RunBase & { status: "failed"; error: string })
  | (RunBase & { status: "stopped" });
```

- `agent_message` steers `running` runs, resumes `done` runs, and rejects the rest.
- Stopping or failing a run stops all of its descendants, so nothing is left orphaned.
- `session_shutdown` aborts every run.

## Agent definitions

Like `pi-subagents`, agents use YAML frontmatter for metadata and the Markdown body for the agent's reusable system instructions. The `description` is for discovery; the body is sent to the child as system content, not as part of the task:

```markdown
---
name: reviewer
description: Reviews changes for correctness and missing tests
deny:
  tools: [edit, write, bash]
  mcp: [github]
  skills: [rex]
---

Review the assigned diff. Report actionable findings with file and line references.
```

- Discover `~/.pi/agent/agents/**/*.md` and, for trusted projects, `.pi/agents/**/*.md` under the session's project root. A launch's `cwd` changes where the child works, not which definitions are discovered.
- Project definitions override user definitions by name, and either can override the built-in `delegate`. Reject duplicate names within one scope and report invalid files with their paths. An explicit unknown agent name fails rather than falling back to `delegate`.
- Require `name` and `description`; accept optional `model`, `thinking`, and `deny`. Expose discovered names and descriptions to sessions that can launch agents and in `/agents`. Package discovery and arbitrary per-agent extension loading are out of scope for v1.

### Capability denylists

- `deny.tools` matches exact registered tool names, including individual MCP tools such as `mcp__github__create_issue`. `deny.mcp` matches configured server names and excludes the entire server. `deny.skills` matches skill names and omits them from built-in discovery and prompt context. Omitted lists are empty.
- Enforce tool denials in the child runtime, not in prompt text: denied tools are neither listed nor callable, including through codemode. Do not connect to denied MCP servers. A nested child adds its own denials to those inherited from its spawner; changing the agent or working directory cannot clear inherited denials. Resuming a run keeps its effective denylist.
- This controls the capabilities the extension exposes; it is not a sandbox. An allowed shell or file tool can still reach resources outside these interfaces.

## Child setup

- Context: `AGENTS.md` and available skills, with the task as the first prompt.
- Keep Pi's base system prompt. Append the shared delegation instructions (`prompt.md`) covering scope, reporting, and supervisor usage, then append the selected agent's Markdown body, if any. The launch's `task` remains a separate user message.
- Subject to the effective denylist, wire up `createCodemodeExtension()` and `createMcpExtension()`, the supervisor tool, and the `agent` tools while `depth < maxDepth`.
- Model and thinking level, each resolved independently: explicit launch argument → agent definition default → spawning session's setting.

## Terminal UX

### Live agents widget

`agents` owns a passive `aboveEditor` widget. Group live runs under one `Agents` header in the active theme's `accent` color, with the same muted `│` / `╰` gutter as edit output in Quiet Transcript. Keep the turn summary below live activity, just above the composer. Configure the preview placement with `activityWidget.outputLayout` in `~/.pi/agent/extensions/agents/config.json`:

**`inline`:** one row per run; use remaining width for the muted preview.

```text
Agents
│ ⠋ delegate · Fix flaky test · running tests · Sonnet/high · 12 passed, 1 retrying…
╰ ? reviewer · Audit migrations · waiting on supervisor · Haiku
```

**`stacked` (default):** show the most recent output lines directly beneath each working run. Set `activityWidget.stackedPreviewLines` to an integer from 1 to 5 (default `3`). This setting has no effect in `inline` mode.

```text
Agents
│ ⠋ delegate · Fix flaky test · running tests · Sonnet/high
│ │ Collected 13 tests
│ │ Running 13 tests…
│ ╰ 12 passed, 1 retrying…
╰ ? reviewer · Audit migrations · waiting on supervisor · Haiku
```

- Show the resolved agent definition name (such as `delegate` or `reviewer`) in bold muted text before the task label. Keep output previews muted without bold. Keep the two distinct: the name says which agent is running, and the label says what it is doing. Preserve the agent name and status at narrow widths; truncate the task label after dropping optional metadata.
- Show the child session's resolved model and effective effort (Pi's thinking level), not the requested override or parent defaults. Use a short model name and append `/high` or the applicable level only when the model supports effort and an effort level is in use. Prefer model metadata over an inline preview; in narrow panes use concise status text, then omit effort and model if necessary. Run details retain the full model identity and applicable level.
- Animate the spinner only while a run is working. Waiting runs have a static marker and status. Completed runs leave the widget; final results go to chat or the foreground tool result. Hide the widget when no runs are active.
- Feed the preview from child events: use the latest visible assistant text or tool progress/output when available, and show the active tool or `Thinking…` before text arrives. Never preview hidden reasoning or tool arguments. Sanitize, truncate, or omit the preview rather than wrapping it or sacrificing the label and status. Full output remains in the inspector. Coalesce rapid updates and animate from one shared timer, stopped when idle or disposed.
- Below the header, reserve up to three run rows and an overflow hint before allocating preview rows. In stacked mode, show up to the configured number per working run; drop older preview lines first in short panes so run status and the composer stay visible. Never take focus or consume keys. The shared dock below shows counts and supports navigation without duplicating the live preview.

### Shared work dock

A standalone `work-dock` extension owns one `belowEditor` widget between the composer and the existing `cursor-footer`. Keep the FleetView flow: collapsed summary → inline roster → inspect. PRs, attachments, Markdown preview, and queued prompts keep their existing above-editor positions. The dock adds no borders, padding rows, or duplicate footer status.

```text
PR · dotfiles#18 ↗ · merged

›

2 agents · 1 process · ↓/← expand
INSERT · Sonnet 1M             dotfiles · main
```

- **Collapsed:** one line; hide it when no provider has rows. On narrow screens, shorten or drop the key hint, then collapse provider counts into `N active` if needed. Show the key hint only when the composer can open the dock.
- **Open:** `↓` or `←` opens from the focused, exactly empty composer after existing input handlers decline the key. Preserve `↑` for queued prompts or prompt history, and leave Vim motions, pending commands, autocomplete, shell input, and modal views alone. A draft (including attachment-only input) is not empty.
- **Expanded:** give the roster real keyboard focus. Use `↑`/`↓` to select, Enter to inspect when available, and Esc to return to the composer. Do not bind `j`/`k`: the global `jj` insert-to-Esc hook can otherwise capture roster input. That hook must also leave non-composer focus alone and must not replay a pending `j` into the composer from another view. Queue-mode keys and hints belong to the queue, not the dock. Leave interrupt and quit behavior intact.
- Show `main` and provider rows in one scrollable roster. At most five item rows plus one help/overflow line, with fewer rows in short panes so the composer and footer stay visible. Preserve selection by row key on updates; if the selected row goes away, select the nearest remaining row. Keep labels and status text, drop secondary fields first, and use Pi's width helpers and active theme (`dim` for hints and separators, `muted` for metadata, `accent` for selection, semantic colors for outcomes). Sanitize provider text before styling it.
- **Inspect:** let the provider UI take focus. On close, return to the roster if it is still available and restore the composer otherwise. If a separate dialog claims focus or the last item disappears, yield without stealing focus back. Update the existing widget in place so live changes do not reorder the dock or reset focus. In RPC, show a plain summary without TUI key hints.
- Put supervisor requests and background results in chat; use the native questionnaire if the root needs user input. Quiet Transcript shows each background result as a compact row with its status, resolved model when available, and run label. Expand tool output to see the Markdown response and run ID. Foreground results appear only as the tool result. The dock shows status, not message bodies.
- `/agents` opens a separate read-only browser with Runs and Agents views. Runs show state, agent name, and parent when nested; Enter opens the same transcript view used by the dock. Agents show the description and definition source. Keep steer, stop, and resume in the agent tools.

Preview with `python3 .pi/agent/extensions/agents/mockups.py --width 72` (or `--width 36` for the narrow view). For the spinner and simulated output, run `python3 .pi/agent/extensions/agents/mockups.py dock --animate` and press `v` to switch layouts. Use `+`/`-` in stacked mode to change the line limit, or override the defaults with `--output-layout` and `--stacked-lines`. The mockup uses the repo's Catppuccin Mocha palette without running Pi.

### Work dock provider API

`work-dock` owns layout, theme, focus, and navigation. It ships no agent or process integration code. Providers decide what to show, own all work and notifications, and can open their own Pi UI with provider-specific controls. They cannot take over dock rendering or its keybindings.

The v1 public contract exposes:

- A unique provider ID and singular/plural summary labels, so a new provider contributes to the collapsed count without any dock changes.
- `snapshot()` returning the ordered rows to display. Each row has a stable provider-local ID, label, and status text, with optional parent ID, semantic tone, and secondary text. The dock uses `(providerId, rowId)` for selection and only nests rows within a provider.
- `subscribe(onChange)` returning an unsubscribe function. The dock refreshes cached snapshots on change, never from `render()` or a polling loop.
- Optional `inspect(rowId, ctx)` invoked only when the user opens a row. The provider owns the inspector UI and any actions it offers. Status-only providers implement no inspector.

Use a versioned, session-local Pi event bus protocol: the dock requests providers with `work-dock:v1:collect` at startup and after `work-dock:v1:providers-changed`. Providers can load in any order and still work without the dock. Unsubscribe when a provider disappears or the session ends; isolate provider failures so unrelated rows remain usable.

The first integrations use that same API:

- `agents` exposes active runs and nesting; its inspector opens the same transcript as `/agents`.
- A separate `pi-processes` adapter reads `processes:request:list` on startup and `processes:changed` thereafter. Its inspector requests `processes:request:combined_output` for a bounded log tail, refreshed on `processes:output_changed` only while that view is open. `/ps`, `/ps:logs`, and process wakeups stay with `pi-processes`.

## SDK checks before implementation

- Prove the child resource loader excludes automatic extension discovery and respects project trust at the child's `cwd`. Verify that the child loads only the intended extensions and that canceling or replacing the root session aborts and disposes its children.
- Use a fake MCP transport to prove denied servers never connect and denied tools never appear in or execute through direct calls or codemode, including when a server registers tools late. Verify runtime filtering before relying on the Markdown policy.
- Exercise a root background question while the root is idle and busy, a question during a foreground root call, and stop while waiting. Verify that each question resolves at most once and that a late answer or late completion cannot revive a stopped run.

## Files

New, in `.pi/agent/extensions/agents/`:

| File | Contents |
|---|---|
| `index.ts` | Session lifecycle, `/agents`, and dock provider wiring |
| `config.ts` | Runtime and activity widget settings |
| `definitions.ts` | Agent discovery, frontmatter validation, and name resolution |
| `tools.ts` | Agent and supervisor tool registration |
| `run.ts` | Launch, steer, resume, stop, and supervisor questions |
| `session.ts` | Isolated child SDK session and capabilities |
| `registry.ts` | The `Run` union and its transitions |
| `browser.ts` | `/agents` and the run transcript view |
| `activity-widget.ts` | Animated agent activity above the editor |
| `prompt.md` | The general-purpose prompt |
| `test/` | Tests |

`.pi/agent/extensions/work-dock/` owns the shared widget, focus, navigation, and typed provider protocol (`api.ts`). `.pi/agent/extensions/work-dock-processes.ts` adapts `pi-processes` to that protocol. The `agents` extension registers its own provider.

Removed when switching over:

- `npm:pi-subagents` in `.pi/agent/settings.json`
- `.pi/agent/extensions/subagent/config.json`
- `.pi/agent/extensions/delegate-only.ts`, which imports `pi-subagents/capability-ceiling`
- `.pi/agent/extensions/processes-list.ts`, which mirrors processes into FleetView. Keep `@aliou/pi-processes` installed and its separate status widget disabled.
- The legacy `.pi/agent/agents/delegate.md` and `.pi/agent/agents/child-mcp.ts`, after folding their general-purpose prompt and MCP setup into the built-in `delegate`.

`.pi/agent/AGENTS.md` changes too: the Workflow section uses the new tool names, documents how to select a named agent, and says when to use `contact_supervisor`.

## Build order and cutover

Ship the agents extension, shared work dock, process adapter, and settings and workflow changes together. The steps below are a build order, not a staged rollout: no opt-in flag or side-by-side FleetView. Keep the cutover in one Git change so the old tools, dock, and process bridge can be restored together.

1. Core: the registry, `agent` in both modes, completion messages, and aborting on shutdown. Test the state transitions against a fake session.
2. Supervisor: `contact_supervisor` and `agent_reply`, including unblocking on stop. Test a full question and answer.
3. Control: `agent_message` (steer or resume) and `agent_stop`, with the stop cascading to descendants.
4. Nesting: pass the depth down and enforce `maxDepth`.
5. Markdown definitions: discovery, validation, precedence, and named launches. Test trusted-project discovery, duplicate and unknown names, prompt composition, and model/thinking overrides.
6. Capability denylists: test direct and codemode tool filtering, whole-server and individual MCP tool exclusions, skill discovery, and inheritance across nesting and resume.
7. The live agents widget, standalone work dock, and `/agents`. Check streamed preview in both layouts, resolved model and effort (including unsupported effort), narrow and short panes, waiting state, and animation cleanup. Test the dock with a fake third-party provider, then agent-only, process-only, mixed, and empty views. Verify late registration, removal, failure isolation, stable selection, and shutdown cleanup. In Pi, check regular and fullscreen layout, narrow/short panes with PR/queue/preview widgets present, draft and attachment input, Vim and `jj`, queue escalation and prompt recall, autocomplete, supervisor dialogs, and focus restoration after inspectors.
8. Verify the cutover in a fresh Pi session with the final settings: only the new agent tools and dock are active, and a default delegate, a Markdown-defined agent, and a background process appear in the same below-editor roster. Verify `/ps`, process logs, and log/exit wakeups still work.

## Runtime limits

Set `maxLiveRuns` and `maxDepth` in `~/.pi/agent/extensions/agents/config.json`:

```json
{
  "maxLiveRuns": 4,
  "maxDepth": 2
}
```

- `maxLiveRuns` defaults to four across the root session, including starting, foreground, nested, and waiting runs. Reject launches and resumes at capacity: queueing a foreground child can deadlock if its parent holds the last slot.
- `maxDepth` defaults to two: the root is depth 0, its agents are depth 1, and those agents can launch foreground children at depth 2. Nested launches are foreground-only.
- Background completions start a turn when the root is idle and arrive as follow-ups when it is busy. Retain the 20 most recent finished runs in memory.
