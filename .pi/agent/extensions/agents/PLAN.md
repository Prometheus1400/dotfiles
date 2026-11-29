# agents: a small in-process subagent extension

Replaces the `pi-subagents` package (nicobailon) with one general-purpose agent we own. The goal is the smallest extension that keeps what we use: background delegation, a child-to-parent supervisor channel, and steering.

## Scope

**In v1**

- One general-purpose agent. No agent files or roles.
- Background by default, with an opt-in foreground (blocking) mode.
- `contact_supervisor`: a child asks a question and blocks until the parent model answers.
- Steer and stop a running child. Resume a finished one.
- A live status widget.
- A maximum nesting depth.
- Children start with only the task, not a fork of the parent conversation.

**Out of v1**

Workflows or a scripting DSL, worktree isolation, forking the parent conversation, persisting runs across a parent restart, and missions, lanes, gates, and scheduling.

## Shape

```mermaid
flowchart LR
  P[Parent session] -- agent / agent_message / agent_stop / agent_reply --> X[extension: registry]
  X -- createAgentSession --> C1[Child depth 1]
  C1 -- agent (if depth < max) --> C2[Child depth 2]
  C1 & C2 -- contact_supervisor --> X
  X -- question / completion message --> P
  X -- setWidget --> W[Status widget]
```

Children are SDK sessions (`createAgentSession` with an in-memory `SessionManager`) in the parent's process. One in-memory registry, `Map<RunId, Run>`, holds every run.

Running in process makes the supervisor channel and the live widget cheap, because the parent can await a child's promise and read its session directly. The cost is that children die with the parent and share its event loop. That fits delegation from an attended terminal. Work that has to outlive the session is out of scope.

## Tools

| Tool | Available to | Behavior |
|---|---|---|
| `agent {task, label, model?, thinking?, cwd?, background = true}` | Parent, and children while `depth < maxDepth` | Background returns an id; a completion message wakes the parent later. Foreground returns the final answer. |
| `agent_message {id, message}` | The run's spawner | Running: steer. Finished: resume with a new prompt, keeping its context. |
| `agent_stop {id}` | The run's spawner | Aborts the run and every descendant. |
| `agent_reply {questionId, answer}` | Root parent | Unblocks a pending `contact_supervisor`. |
| `contact_supervisor {question, context?}` | Every child | Blocks until answered, or until the run is stopped. |

The parent model answers supervisor questions itself. When it needs a decision only the user can make, it asks with `ask_user_question` and relays the answer through `agent_reply`. The user can also answer by typing in the parent session. The general-purpose prompt sets this expectation, so the extension adds no UI for it.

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

## Child setup

- Context: `AGENTS.md` and skills, with the task as the first prompt.
- A short appended system prompt (`prompt.md`) covering scope, the final-report format, and when to use `contact_supervisor`.
- Extensions: `createCodemodeExtension()` and `createMcpExtension()`, the supervisor tool, and the `agent` tools while `depth < maxDepth`.
- Model and thinking level: inherited from the parent unless the call passes `model` or `thinking`.

## Widget

One line per active run, above the editor:

```
◐ a3 fix flaky test   · bash          · 41s · 12k tok
? a4 audit migrations · waiting on supervisor
✓ a2 scan configs     · done (unread)
```

A `/agents` command lists runs and opens a run's transcript.

## Files

New, in `.pi/agent/extensions/agents/`:

| File | Contents |
|---|---|
| `index.ts` | Tool and command registration, event wiring |
| `run.ts` | Spawn, run, steer, resume, stop |
| `registry.ts` | The `Run` union and its transitions |
| `supervisor.ts` | The question and answer channel |
| `widget.ts` | The status widget |
| `prompt.md` | The general-purpose prompt |
| `test/` | Tests |

Removed when switching over:

- `npm:pi-subagents` in `.pi/agent/settings.json`
- `.pi/agent/extensions/subagent/config.json`
- `.pi/agent/extensions/delegate-only.ts`, which imports `pi-subagents/capability-ceiling`
- `.pi/agent/agents/delegate.md` and `.pi/agent/agents/child-mcp.ts`

`.pi/agent/AGENTS.md` changes too: the Workflow section uses the new tool names and says when to use `contact_supervisor`.

## Phases

1. Core: the registry, `agent` in both modes, completion messages, and aborting on shutdown. Test the state transitions against a fake session.
2. Supervisor: `contact_supervisor` and `agent_reply`, including unblocking on stop. Test a full question and answer.
3. Control: `agent_message` (steer or resume) and `agent_stop`, with the stop cascading to descendants.
4. Nesting: pass the depth down and enforce `maxDepth`.
5. The widget and `/agents`.
6. Switch over: remove `pi-subagents`, update `AGENTS.md`, and try it in a real session.

## Open decisions

| Decision | Proposed | Why |
|---|---|---|
| Who receives nested questions | The root parent, labeled with the chain (`a3 › a7`) | Routing to the immediate parent deadlocks if that parent is blocked on the child in the foreground. |
| Default `maxDepth` | 2 | Children can delegate once more. |
| Concurrency | 4 running at once, the rest queued | Keeps one event loop responsive. |
| Finished runs | Kept in memory for resume until the parent exits | No persistence in v1. |
