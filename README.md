# dotfiles

Clone this repository in `~/dotfiles` and use Stow for the configuration files.

## Pi workflow

Reserve the `todo` tool for complex tasks where tracking dependencies or progress helps. For routine work, including small edits and their verification, just do the work. A turn having several steps is not enough reason to start a task list.

Use `/toast [message]` to preview a transient Pi notification. Local extensions
can call `pi.events.emit("toast:show", "Message")` for non-urgent confirmations
that are safe to miss. Toasts never enter the transcript; use normal notifications
for errors, warnings, and anything that needs action.

`quietTranscript.skillReads` labels reads of `SKILL.md` as `skill` in the transcript.
Set it to `false` in `.pi/agent/settings.json` to show them as ordinary reads.
The underlying tool and the `quietTranscript.levels.read` setting are unchanged.

Press **Ctrl+O** or run `/tool-view` to cycle **Collapsed → Highlights → Expanded**.
Pass a view name to `/tool-view` to jump directly to it. **Highlights** previews failed calls, file changes, user-question
answers, and agent calls; successful reads, searches, and shell commands stay
folded. Override successful previews by exact tool name with
`quietTranscript.highlights`, e.g. `{ "agent": false, "web_search": true }`.
Existing live and persistent blocks still display.

See [Composing Pi extensions](.pi/agent/extensions/COMPOSITION.md) for Work Dock
providers, Quiet Transcript presentation hints, and composer widget roles.

Use `agent` to delegate and `/agents` to browse runs and agent definitions. The
live **Agents** widget sits above the composer. When the composer is empty,
press **↓** or **←** to open the shared agent and process dock below it. **Enter**
opens live output for the selected run or process. **Tab** switches between
Output and Details. Scroll up to pause following, press **End** to jump to the
latest output, or press **Esc** to go back.

`agent_status` checks a run you launched by ID without interrupting it. It shows
active tools and time since last observed activity; `includeOutput: true` adds
a short output preview. A silent shell command may still be running normally.
Child sessions have built-in `bash`, but do not load or share `pi-processes`.

Agent replies go directly into the caller's context. Background replies appear
as compact completion rows; switch to **Expanded** to see the full response.
Foreground replies are tool results. The child's working transcript stays
separate and can be inspected with `/agents`. Supervisor questions and delivered
answers appear as linked transcript rows. **Expanded** shows the full text,
question context, and the matching question ID.

Optional settings in `~/.pi/agent/extensions/agents/config.json`:

| Setting | Default |
| --- | --- |
| `maxLiveRuns` | `4` across the session, including waiting and nested runs |
| `maxDepth` | `2`, with the main session at depth `0` |
| `activityWidget.outputLayout` | `off`; set to `stacked` for a preview under each run or `inline` for one line at the end of the row |
| `activityWidget.stackedPreviewLines` | `3` (range `1`–`5` in stacked mode) |

## tmux picker

The picker is maintained in [Prometheus1400/tmux-picker](https://github.com/Prometheus1400/tmux-picker)
and installed by TPM. After reloading tmux configuration, press Prefix-I to
install plugins. Press Prefix-U to update them. Prefix-o opens the picker.

Install tmux 3.3+, fzf 0.71+, and Lua 5.1+ or LuaJIT separately. Their executables
must be available in tmux's PATH. When changing your shell PATH on an existing
server, run `tmux set-environment -g PATH "$PATH"` and
`tmux set-environment PATH "$PATH"` from that shell.

Picker development lives in a separate checkout at `~/Repos/tmux-picker`:

```sh
git clone git@github.com:Prometheus1400/tmux-picker.git ~/Repos/tmux-picker
cd ~/Repos/tmux-picker
tests/run
TPM_SOURCE="$HOME/.tmux/plugins/tpm" python3 tests/tpm.py
```

The TPM clone is the runtime copy. Make picker changes in the development
checkout, publish them, then update the installed plugin through TPM.
