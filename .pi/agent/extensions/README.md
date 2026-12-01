# Pi extensions

Local extensions for Pi. Stow links `.pi/agent` to `~/.pi/agent`, so these load from `~/.pi/agent/extensions`. Pi auto-discovers every `name.ts` and every `name/index.ts` in this directory.

- **Reload** with `/reload` after editing, installing dependencies, or changing settings.
- **Disable** an extension by deleting (or moving out) its file or directory. Entries in `settings.json` named below can switch some features off without deleting anything. `settings.json` `packages` also lists `dim-composer.ts`, `prompt-recall.ts`, and `quiet-transcript.ts` by path; Pi loads each path once. Remove those entries too if you delete the files.
- Cross-extension APIs (Work Dock providers, Quiet Transcript hints, Composer decorators, layout roles, native transcript decorations): [COMPOSITION.md](COMPOSITION.md).
- UI conventions for new extensions: [AGENTS.md](AGENTS.md).
- Settings live in `.pi/agent/settings.json`. "Set here" values below are what that file contains now; "default" is what the code uses when the key is absent.

## Index

| Extension | Area | What it does |
| --- | --- | --- |
| [quiet-transcript](#quiet-transcript) | Transcript | Folds tool calls into compact rows; `Ctrl+O` / `/tool-view` cycle views |
| [codemode-view](#codemode-view) | Transcript | Formatted, highlighted codemode scripts under quiet-transcript rows |
| [code-blocks](#code-blocks) | Transcript | Fenced code block style and table header color |
| [image-chips](#image-chips) | Transcript | Pasted image paths become `[Image N]` chips and attachments |
| [trim-output](#trim-output) | Transcript | Drops invisible trailing spaces from rendered lines |
| [toast](#toast) | Transcript | Transient bottom-right notices; `/toast` |
| [composer](#composer-helper-not-an-extension) | Composer | Helper only: decorator host and focus helpers |
| [composer-layout](#composer-layout) | Composer | Lays out widgets above the composer; docks the working line |
| [composer-links](#composer-links) | Composer | Underlines URLs in the composer and sent messages |
| [dim-composer](#dim-composer) | Composer | Panel background and `shell` / `local shell` hint |
| [prompt-recall](#prompt-recall) | Composer | `↑` on an empty composer opens searchable prompt history |
| [prompt-stash](#prompt-stash) | Composer | Stash, swap, restore a prompt draft |
| [steer-queue](#steer-queue) | Composer | Queue messages while busy; escalate to steer or interrupt |
| [vim-jj](#vim-jj) | Composer | `jj` in INSERT mode acts as Esc (pi-vim) |
| [clear](#clear) | Composer | `/clear` as an alias for `/new` |
| [cursor-footer](#cursor-footer) | Footer & status | Footer: model, context %, statuses, cwd, branch, MCP health |
| [dashboard](#dashboard) | Footer & status | Boxed startup header |
| [turn-usage](#turn-usage) | Footer & status | Per-turn token, cache, time summary and CPU / RAM readout above the composer |
| [stock](#stock) | Footer & status | `/stock` intraday chart widget |
| [work-dock](#work-dock) | Dock & agents | Shared roster of live agents and processes below the composer |
| [work-dock-processes](#work-dock-processes) | Dock & agents | Publishes `pi-processes` processes to the dock |
| [agents](#agents) | Dock & agents | Delegate to child agents; `/agents` browser; activity widget |
| [md-viewer](#md-viewer) | Review & files | `/md` live Markdown widget above the composer |
| [review](#review) | Review & files | Local web dashboard: context usage, code and Markdown review |
| [changed-files](#changed-files) | Review & files | `/changed` opens session-edited files in `$EDITOR` |
| [rewind](#rewind) | Review & files | `/rewind` restores files and chat to before a prompt |
| [session-prs](#session-prs) | Review & files | `pr` tool, PR status widget, `/prs` |
| [date-context](#date-context) | Context injection | Injects the local date and timezone |
| [rex-context](#rex-context) | Context injection | Tells the model whether it runs in a Rex pane |
| [skills-list](#skills-list) | Misc | `/skills` browser |
| [shell-guard](#shell-guard) | Misc | Approval prompt for destructive shell commands |
| [no-update-nag](#no-update-nag) | Misc | Silences startup update checks |

Helper-only directories (no default export, imported by the extensions that own them): `composer/`, `composer-layout/`, `native-transcript/`, `toast/`, and the non-`index.ts` files inside each extension directory. `processes.json` is data, covered under [work-dock-processes](#work-dock-processes).

Two names to keep apart: `dashboard.ts` is the startup header; the `/dashboard` command comes from [review](#review).

## Transcript

### quiet-transcript

`quiet-transcript.ts` + `quiet-transcript/` (helper modules). Replaces Pi's per-call tool boxes with compact rows. A *segment* is the run of tool calls between two pieces of visible content. While the agent runs, consecutive `minimal` calls share a running summary. After it settles, foldable segments become a compact or grouped summary, for example:

```
▸ 󰏫 src/config.ts +2 -1 · 󰈙 2 󰍉  3 · 󰅖 1 failed · 14.2s
```

Also renders the working row (elapsed time, tokens, call in flight), `agents-complete` and process notifications, ACP nudge entries, and compacts delegate notifications in user messages. Footer status `tools <view>` shows the current view.

- Commands: `/tool-view [collapsed|highlights|expanded]`
- Keys: `Ctrl+O` cycles Collapsed → Highlights → Expanded (only while the composer has focus)
- Setup: none. APIs for other extensions are in [COMPOSITION.md](COMPOSITION.md#quiet-transcript-publish-presentation-hints).

**Views**

| View | Shows |
| --- | --- |
| Collapsed | Compact or grouped summaries; live and persistent blocks still show |
| Highlights | Collapsed, plus short previews of failed calls and selected successful calls (file changes, user-question answers, agent calls) without unfolding neighbors |
| Expanded | Every call open (Pi's tools-expanded state) |

Leaving Expanded through Pi's own toggle lands on Collapsed.

**Settings** (`quietTranscript` in `settings.json`, all optional)

| Key | Values | Default | Set here |
| --- | --- | --- | --- |
| `collapsedView` | `compact`, `grouped`, `auto` (group when the compact summary would be clipped) | `compact` | `auto` |
| `highlights` | `{ [tool]: boolean }`: override whether successful calls of that tool preview in Highlights, e.g. `{ "agent": false, "web_search": true }` | none | – |
| `lead` | `icon`, `dot`, `icon+dot`, `bar` | `icon` | – |
| `levels` | `{ [tool]: level }`, see below | see below | see below |
| `skillReads` | `true` labels `SKILL.md` reads as `skill` (display only; uses the `read` level) | `false` | `true` |
| `inlineKeep` | number of recent `inline-until-done` tool calls to keep open during a run (at least 1) | `3` | – |
| `diffLines` | preview cap for edit blocks | `20` | `8` |
| `writeLines` | preview cap for write blocks | `8` | – |

Invalid values fall back to the default.

**Tool levels** (`levels.<tool>`; tools not listed are `minimal`)

| Level | Behavior |
| --- | --- |
| `persistent` | The call keeps its own block after the run and separates the summaries on either side |
| `inline` | Block stays open until the run settles, then folds into the summary |
| `inline-until-done` | Running calls and the `inlineKeep` most recent calls at this level stay open during the run. New calls at this level fold older finished calls into the summary. All calls fold when the run settles |
| `minimal` | Folded into the shared summary |
| `hidden` | Not shown |
| `native` | Pi's own renderer for that tool |

`levels.thinking` takes the same modes. `inline-until-done` folds thinking when the assistant message finishes; `native` keeps Pi's thinking rendering. `levels.bash: "native"` also keeps Pi's frame for user shell commands (`!` and `!!`); otherwise those are drawn as quiet rows.

Default levels: `edit`, `write`, `ask_user_question` → `inline`; `thinking` → `inline-until-done`.

Set here: `edit`, `write`, and `ask_user_question` `persistent`; `todo` `hidden`; `thinking`, `web_search`, `bash`, and `codemode` `inline-until-done`.

Bash blocks wrap the command under their header: up to 2 rows and the last 5 output rows, or in Expanded the whole command and the last 12 output rows.

Related Pi settings in use: `hideThinkingBlock: true` (Pi's own thinking block is hidden; `levels.thinking` draws thinking inline instead).

### codemode-view

`codemode-view/index.ts`. Publishes a Quiet Transcript presentation for the `codemode` tool: the script (formatted with prettier once its call is complete, syntax highlighted) and the nested tool calls under the row header. Live blocks show the last five output rows, like Bash. Highlights previews successful scripts; Expanded shows the whole script, every nested call, and the full output.

- Setup: `npm install` in `codemode-view/` (prettier). Without it, scripts are shown unformatted.
- Disable: delete `codemode-view/`; codemode rows revert to header plus output.
- Uses the `levels.codemode` setting from quiet-transcript (set here: `inline-until-done`).

### code-blocks

`code-blocks.ts`. Fenced code blocks lose their ``` rows and get the language as a dim italic label; Markdown table header rows take the heading color. Patches Pi's Markdown renderer.

- Settings (`codeBlocks`):

| Key | Values | Default | Set here |
| --- | --- | --- | --- |
| `style` | `plain` (label row, then code), `rail` (dim left bar with corners), `rule` (thin lines above and below), `bg` (darker background) | `rail` | `rail` |
| `wrap` | `wrap` (continue on next row inside the block), `truncate` (cut with `…`) | `wrap` | `truncate` |
| `label` | show the language | `true` | – |
| `shade` | `bg` style only, 0–1, how far the background moves from the user-message color toward the text color | `0.015` | – |

- Disable: delete the file. There is no off setting.

### image-chips

`image-chips/index.ts`. Pasting (or inserting) text that is an absolute or `~/` path to a PNG, JPEG, GIF, or WebP file turns it into an `[Image N]` chip in the composer. On send, the files are attached as images (20 MiB total, 10 per prompt, magic-byte checked); a failure notifies and restores the text. Backspace/Delete in INSERT mode removes a whole chip. Text starting with `!` or `/command` is left alone. Sent messages show the chips in the inline-code color; Pi's resize notes collapse into `[Image]`. Chips survive `/reload`.

- Transcript previews are drawn only when Pi's `terminal.showImages` is on (set here: `false`, so only chip labels show); `terminal.imageWidthCells` (set here: `60`) sets preview width.
- Disable: delete `image-chips/`.

### trim-output

`trim-output.ts`. Removes trailing plain spaces (that show nothing) from every rendered line, to cut terminal output on full redraws. Leaves lines with backgrounds, inverse, underline, strike, or images alone. Patches `tui.render`. No settings.

### toast

`toast.ts` + `toast/api.ts` (helper: `toastChannel`, `showToast`). Bottom-right bordered overlay notices that fade after 4.5 s, up to four stacked, never entering the transcript. Also redirects Pi's `Reloaded …` status to a toast and drops `Tool output: …` status lines.

- Commands: `/toast [message]` previews one.
- API: `pi.events.emit("toast:show", "text")` or `showToast(pi.events, { message, title?, key?, tone?, durationMs? })`. `tone` is `info`, `success`, `warning`, or `error`; a toast with the same `key` replaces the one on screen. Use real notifications for errors and anything needing action.
- Hidden when the terminal is under 16 columns or 11 rows.

## Composer / editor

Several of these attach through the shared decorator host in `composer/api.ts`; see [COMPOSITION.md](COMPOSITION.md#composer-decorate-the-active-editor). Decorator order: dim-composer 10, prompt-recall 20, composer-links 25, image-chips 30.

### composer (helper, not an extension)

`composer/api.ts` (`publishComposerDecorator`, mode reader) and `composer/focus.ts` (`getComposer`, `bindFocus`). No default export; nothing to enable or disable. The first publisher installs the host; `cursor-footer` reads the Vim mode label through it.

### composer-layout

`composer-layout.ts` + `composer-layout/` (`roles.ts`, `dock-spacing.ts`, helpers). Lays out widgets above the composer in shared slots (`dockFill`, `dockActivity`, `dockTurnSummary`, `dockQueue`; `dockTrailing` text joins the turn summary row when it fits) and moves Pi's live working line into that dock. TUI only. Patches sibling render functions; a zero-row widget under the editor is how it finds them. Used by md-viewer, agents, work-dock-processes, turn-usage, steer-queue.

- Disable: delete `composer-layout.ts` (widgets then stack in Pi's default order). Delete `composer-layout/` only if you also remove everything that imports `roles.ts`.

### composer-links

`composer-links/index.ts`. Underlines `http(s)://` URLs in the composer and in sent user messages in the link color. No settings. Delete the directory to disable.

### dim-composer

`dim-composer.ts`. Draws the composer as a panel on the user-message background. When the text starts with `!` it shows a `shell` hint (and colors the prefix); `!!` shows `local shell`. Listed in `settings.json` `packages`.

### prompt-recall

`prompt-recall.ts`. Press **↑** on an empty, focused composer with no autocomplete open to open a prompt-history picker with fuzzy search.

- Keys in the picker: `↑`/`↓` move, `Tab`/`Shift+Tab` cycle scope (session → repo → all; opens on repo), `Shift+↑/↓` scroll the preview, `Enter` loads the prompt into the composer, `Esc` or `Ctrl+C` closes.
- Reads other sessions' JSONL under Pi's sessions dir; "repo" matches sessions whose cwd is in the same git root (or the same folder). Prompts starting with `!` are skipped.
- Listed in `settings.json` `packages`.

### prompt-stash

`prompt-stash.ts`. Parks the current draft and restores it later. The draft is saved under `~/.pi/agent/drafts/` keyed by session file and survives restarts; the footer shows `stash · <preview>`.

- Keys: `Ctrl+Shift+S` stashes the draft; with a stash present it swaps (stashes the current text and restores the stashed one), or restores into an empty editor.
- Commands: `/stash pop` restores, `/stash clear` discards.
- No settings. Needs a terminal that can send `Ctrl+Shift+S`.

### steer-queue

`steer-queue.ts`. Messages sent while the agent is busy go into a queue widget instead of interrupting.

- **Enter** (busy) queues the message, to be sent once the run finishes.
- **Enter** on an empty editor: first press turns every queued message into a steer (delivered at the next turn end); second press interrupts the run and sends the steers.
- **↑** on an empty editor enters queue mode: `↑`/`↓` select, `Enter` escalate that item, `Tab` or `e` edit, `Backspace`/`Delete`/`d` remove, `Esc` leave.
- **Esc** (abort) leaves the queue in the widget; nothing auto-sends.
- Keys pass through when anything but the composer has focus.
- `keybindings.json` unbinds `app.message.followUp` and `app.message.dequeue`; steer-queue handles queueing instead.

### vim-jj

`vim-jj.ts`. In pi-vim INSERT mode, `jj` typed within 250 ms is Esc (to NORMAL); otherwise the held `j` is inserted. Listens to the `pi-vim:mode-change` event.

- Setup: needs the `npm:pi-vim` package (already in `settings.json` `packages`). Pi-vim settings: `piVim.borderSync` (set here: all modes `mode`).
- Without pi-vim the mode stays `insert`, so the first `j` is always held for 250 ms.

### clear

`clear.ts`. `/clear` waits for idle, then starts a new session (same as `/new`; the old session stays resumable).

## Footer & status

### cursor-footer

`cursor-footer.ts`. Replaces Pi's footer:

```
<Vim mode ·> <model> <window> <thinking> · <ctx %>     <statuses>  <cwd> · <branch>
```

Context % turns yellow at 70% and red at 90%. When a router model answers with a different model, the head reads `Auto → Opus 5.5 (O3 H2)` (latest routed model, plus per-prompt mix when not uniform). Extension statuses go right of center and yield to the cwd on a narrow row; the cwd shrinks to `…/` tails, then drops. Statuses `prompt-stash` and `pi-dashboard` get their own row(s) above. A `usage` status is dimmed.

- MCP health: reads `mcp.json` (global and `<cwd>/.pi/mcp.json`; servers with `enabled: false` are skipped). Shows `mcp connecting n/m` for 15 s, then `mcp down: <names>` for servers with no registered `mcp__<name>__*` tools.
- Re-renders every 3 s. No settings.

### dashboard

`dashboard.ts`. Boxed header in place of Pi's startup banner: version, model and thinking level, directory, git branch with ahead/behind/changed/untracked marks, and loaded context files, skills, and prompts. While the transcript is shorter than the terminal, blank rows push the composer and footer to the bottom. Scrolls away with the first messages; display only. TUI only.

- Settings (`dashboard`): `enabled: false` restores Pi's header (default `true`; not set here).
- Pair with `quietStartup: true` (set here) to hide Pi's resource listing.

### turn-usage

`turn-usage.ts`. After each run, a dim line above the composer: `12K in · 1.2K out · cache 80% · 4.2s · 3m ago`, shortened to fit. Clears when the next run starts; after an abort or on resume it shows only the age of the last user message.

A dim, right-aligned `cpu 12% · ram 34% (42/124G)` readout shares the turn summary row when both fit, and takes its own row otherwise. It is hidden while a turn is running. It turns the warning colour at 90% CPU or RAM. Reads `/proc` on Linux (RAM counts reclaimable cache as free) and Node's `os` counters elsewhere.

- Settings (`turnUsage.systemStats`): `false` hides the readout (default on). An object sets `intervalSeconds` (default `2`, minimum `1`) and `show`, which picks and orders readouts from `"cpu"`, `"ram"`, `"load"` (default `["cpu", "ram"]`).

### stock

`stock.ts`. `/stock AAPL` shows a price line and an intraday sparkline widget above the composer, refreshed every 60 s from Yahoo Finance's chart endpoint (network access required). `/stock off` removes it. TUI only. No settings.

## Dock & agents

Work Dock has two states: a collapsed one-line count below the composer, and an expanded roster. Providers are published by `agents` and `work-dock-processes`; API in [COMPOSITION.md](COMPOSITION.md#work-dock-publish-live-rows).

### work-dock

`work-dock/index.ts` (+ `api.ts`, `inspector.ts`, `process-activity.ts`). Collects rows from published providers and shows counts like `2 agents · 1 process` below the composer. RPC clients get the collapsed counts only.

- With the composer empty, **↓** or **←** opens the roster. Use **↑**/**↓** to select, **Enter** to inspect, and **x** to stop the selected item. You’ll see a toast if the item doesn’t support stopping. **Esc**, `Ctrl+C`, and `Ctrl+D` close the roster.
- Inspector keys: `Tab` (or `←`/`→`) switches Output / Details, `↑`/`↓`, `PageUp`/`PageDown`, `Ctrl+U`/`Ctrl+D`, `Home`/`End` scroll (scrolling up pauses following; `End` resumes), `Ctrl+O` toggles the provider's view when offered, `Esc` goes back.
- No settings. Delete the directory and `agents` / `work-dock-processes` lose their dock (both import `work-dock/api.ts`; delete or edit them too).

### work-dock-processes

`work-dock-processes.ts`. Publishes live background processes from the `@aliou/pi-processes` package (in `settings.json` `packages`) to the dock, and draws a one-line-per-process activity widget (last output line) in the composer dock. Talks to pi-processes over `processes:*` events and inspects output through the Work Dock inspector.

- Setup: `npm:@aliou/pi-processes` installed. Delete the file to disable.
- `processes.json` (next to the extensions) is pi-processes' settings file, edited by that package's `/ps:settings`: here `widget.showStatusWidget: false` and `widget.dockDefaultState: "closed"`. Its location and format are that package's; not verified here.

### agents

`agents/index.ts` + modules (`tools.ts`, `run.ts`, `session.ts`, `registry.ts`, `activity-widget.ts`, `browser.ts`, `definitions.ts`, `config.ts`, `supervisor-notice.ts`, `transcript-view.ts`, `prompt.md`, tests in `test/`). Delegates work to child agent sessions and shows them in a live widget above the composer and in the Work Dock.

- Tools registered: `agent`, `agent_message`, `agent_status`, `agent_stop`, `agent_reply`, `contact_supervisor`. Children get a subset (`contact_supervisor` for asking the parent; `agent` only while below `maxDepth`). Children have built-in `bash` but do not load or share `pi-processes`.
- Commands: `/agents` browses runs and definitions (`←`/`→`/`Tab` switch tab, `↑`/`↓` select, `Enter` opens a run, `Esc` closes).
- Definitions: Markdown files with front matter (`name`, `description`, optional `model`, `thinking`, `deny`) in `~/.pi/agent/agents/` and, in trusted projects, `<repo>/.pi/agents/`. A built-in `delegate` agent always exists. Duplicate names within one scope are dropped with a warning.
- Settings: `~/.pi/agent/agents.json` (not `settings.json`; absent by default):

| Key | Default |
| --- | --- |
| `defaultModel` | unset (children use the parent's model); `provider/model` or a unique model ID. Precedence: the call's `model`, the definition's `model`, then this |
| `maxLiveRuns` | `4`, across the session including waiting and nested runs |
| `maxDepth` | `2` (main session is depth `0`) |
| `activityWidget.outputLayout` | `off`; `stacked` shows a preview under each run, `inline` one line at the row end |
| `activityWidget.stackedPreviewLines` | `3` (1–5) |

- Transcript: completion and supervisor question/answer rows are custom messages/entries rendered by quiet-transcript and `supervisor-notice.ts`. Child transcripts are separate and inspected with `/agents` or the dock.
- Needs `work-dock/api.ts` and `quiet-transcript/api.ts`. Disable by deleting `agents/`.

## Review & files

### md-viewer

`md-viewer/index.ts` + modules. A live Markdown widget above the composer that doesn't take focus. Image mode renders styled Markdown in headless Chrome/Chromium and sends the visible slice over Kitty graphics; falls back to Pi's native Markdown renderer when the browser or graphics protocol is unavailable. Follows saves, and tells the agent the active file path with new prompts. Full usage in [md-viewer/README.md](md-viewer/README.md).

- Commands: `/md` (reopen last file, picker, or close if open), `/md <path>`, `/md pick`, `/md text`, `/md image`, `/md close`, `/md style [classic|pi|cursor|paper]`, `/md zoom <percent>`.
- Keys (composer keeps focus): `Ctrl+U` / `Ctrl+D` half page; `Alt+PageUp/PageDown` page; `Alt+↑/↓` a few lines; bare `PageUp/PageDown` page in regular mode.
- Setup: `npm ci` in `md-viewer/` (`highlight.js`, `marked`, `puppeteer-core`; no `node_modules` is installed here at the moment). Env `PI_MD_CHROME` points to a Chromium binary if auto-detection fails.
- Disable: delete `md-viewer/`.

### review

`review/index.ts` + modules (server, web UI, tests). Starts a loopback web dashboard for the current session: context-window usage and composition, and code (unstaged, commit ref, GitHub PR) and Markdown review with draft comments sent back to Pi. Footer status `dashboard · <state> · Open ↗` links to Markdown (`review.page` = `context`, `code` or `markdown` picks the page). Full usage in [review/README.md](review/README.md).

- Commands: `/dashboard` and `/review` start (or show) the server; `url` prints the full URL (keep it private; it grants access); `stop` closes it.
- Settings (`review`, optional; not set here): `theme` (`mocha` default, `graphite`, `paper`, `system`), `markdownTheme` (`cursor` default, `inherit`, `graphite`, `mocha`, `paper`).
- Setup: Pi 1.6.1+, Node 22.19+, Git; `npm ci --omit=dev --prefix ~/.pi/agent/extensions/review`; `gh` authenticated for PR review.
- Disable: delete `review/`. The `pi-dashboard` footer status goes with it.

### changed-files

`changed-files.ts`. `/changed` opens the files this session wrote or edited (successful `edit`/`write` calls on the current branch) in an editor. With nvim, it also loads a Snacks sidebar tree (folders collapsed, per-file `n writes, n edits`) and a quickfix list titled `pi changes`, starting at the first changed line; `:PiChanged` or `<leader>tc` reopens the tree. Other editors get the file list as arguments.

- Editor: `$PI_CHANGED_EDITOR`, then `$EDITOR`, then `nvim`. The tree needs nvim with Snacks.nvim.
- TUI only; refuses while the agent is busy.

### rewind

`rewind/index.ts` + `files.ts`, `journal.ts`. `/rewind` lists your prompts; choosing one previews the files that would be restored to their state before it, then offers **files + chat** (default), **files only**, or **chat** (when no tracked files need restoring). Refuses if a file changed since Pi wrote it. Details and limits (journal in memory, tracks only `edit`/`write`, cleared on branch switch, session change, or reload; bounded to 50 prompts, 1,024 writes, 32 MiB) in [rewind/README.md](rewind/README.md).

- Commands: `/rewind` (idle only).
- Implementation: registers overrides of the `edit` and `write` tools (`defaultActive: false`) that journal original contents.
- Disable: delete `rewind/`.

### session-prs

`session-prs/index.ts` + `events.ts`, `view.ts`, `status-notice.ts`. Registers a `pr` tool (`track`, `untrack`, `refresh`) that the agent calls with a PR URL or `owner/repo#N`, and shows tracked PRs as quiet rows, e.g. `PR · owner/repo#42 ↗ · open · CI passed · approved · Title`. Open PRs are polled once a minute; a merged or closed PR queues a `session-prs.status.v1` message for the next turn, shown as `▸ pr · merged · owner/repo#42 · Title`. A successful bash `gh pr create` is tracked automatically. Details in [session-prs/README.md](session-prs/README.md).

- Commands: `/prs` or `/prs refresh` fetches status; `/prs clear` dismisses the widget on the current branch.
- Setup: `gh` authenticated for the PR's host. Tracking is stored in session entries.
- Disable: delete `session-prs/`.

## Context injection

Both add a `<environment_context>` custom message before an agent run (and after compaction) only when its content differs from the last one in the visible history, rendered as a dim one-liner. They change what the model sees, not tool behavior.

### date-context

`date-context.ts`. Injects the local date and timezone, and tells the model to run `date` in bash for the time. Shown as `Date context · <date> · <tz>`. No settings.

### rex-context

`rex-context.ts`. Tells the model whether `$REX_BLOCK` identifies a verified Rex pane, an unverified one, or none. Verification runs `rex whoami --json` (1 s timeout). Nothing is injected when there is no `REX_BLOCK` and nothing was injected earlier. Shown as `Rex context · pane verified|pane unverified|no pane`.

- Setup: `rex` binary and `REX_BLOCK` env (set by Rex).

## Misc

### skills-list

`skills-list.ts`. `/skills` opens a read-only browser of loaded skills: scope, source, whether it is advertised to the model or explicit-only, and whether `/skill:<name>` is registered. Type to filter; `↑`/`↓` move, `Enter` shows details, `Esc` clears the filter, goes back, or closes. Outside the TUI it prints a plain list. Takes no arguments.

### shell-guard

`shell-guard/index.ts` + `policy.ts`. Parses `bash` tool calls, `process` start calls, and user `!`/`!!` shell commands, and asks `Cancel` / `Run once` before: recursive `rm` of broad or sensitive targets (the cwd or an ancestor, `$HOME`, top-level directories, `.git`, `~/Desktop`, `Documents`, `Downloads`, `Library`, `.ssh`, `.pi`, `.config`, and similar, or unresolved variables), `diskutil` erase/partition, `mkfs` or `dd of=` to a disk device, and destructive syntax it can't parse. Looks inside `sudo`/`env`/`command` and `sh -c` strings. With no UI it blocks and says approval is required.

- Setup: `npm install` in `shell-guard/` (`sh-syntax`). No settings. Delete `shell-guard/` to disable.

### no-update-nag

`no-update-nag.ts`. Sets `PI_SKIP_VERSION_CHECK=1` and stubs the package-update check, so no "new version" or "package updates available" notice appears at startup. `pi update` still works. Delete the file to restore the notices.
