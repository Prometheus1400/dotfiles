# dotfiles

Clone this repository in `~/dotfiles` and use Stow for the configuration files.

## Pi workflow

Install Pi globally, then run `cd ~/dotfiles/.pi && npm run setup`. The extension
packages are npm workspaces: this installs all their dependencies and links the
global Pi packages for development. Commit dependency changes with the shared
`.pi/package-lock.json`; use `npm ci` in `.pi` for a clean install.

Reserve the `todo` tool for complex tasks where tracking dependencies or progress helps. For routine work, including small edits and their verification, just do the work. A turn having several steps is not enough reason to start a task list.

Press **Ctrl+O** (or run `/tool-view`) to toggle tool output between Collapsed
and Expanded. Use `subagent` to delegate and `/subagents` to browse runs.
With an empty composer, **↓** or **←** opens the shared subagent and process dock.
Invoke `/skill:review` when you want a scope-only review; it never runs automatically.
Use `/toast [message]` to preview a transient notification; toasts never enter
the transcript, so use normal notifications for anything that needs action.

Per-extension commands, keys, settings, and setup are in the
[Pi extensions catalog](.pi/agent/extensions/README.md). For cross-extension
APIs (Work Dock providers, Quiet Transcript hints, composer widget roles), see
[Composing Pi extensions](.pi/agent/extensions/COMPOSITION.md).

## Optional desktop services

To show upcoming events in SketchyBar, install Python 3 and Homebrew's
`ical-buddy`, then set `SKETCHYBAR_EVENT_CALENDAR` to the calendar name in
`~/.config/sketchybar/events.local.sh` or in SketchyBar's environment.

On a Linux host with Rex and systemd, `mkdir -p ~/.local/state/rex-snapshot`
before enabling `rex-snapshot.service`. Run `~/scripts/rex-snapshot linger`
if the user service should stay up after logout.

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
