#!/bin/bash
# Run a command from a k9s plugin in a popup or a side split of the
# multiplexer k9s runs in (Rex or tmux).
# Usage: open.sh popup|split COMMAND [ARG...]
set -euo pipefail

mode=$1
shift
# The new pane starts from the multiplexer's environment, not k9s's, so carry
# over what the command needs to reach the cluster.
printf -v cmd '%q ' env PATH="$PATH" ${KUBECONFIG:+KUBECONFIG="$KUBECONFIG"} "$@"

if [ -n "${REX_BLOCK:-}" ]; then
  case $mode in
    split) exec rex split -b "$REX_BLOCK" --split=right --shell=none -- /bin/sh -c "$cmd" ;;
    popup)
      # A floating layer over the window that holds k9s; it closes when the command exits.
      exec rex do -e '
        local window_id
        for _, block in ipairs(assert(rex.session.list_blocks{}).blocks or {}) do
          if block.block_id == rex.args.block then window_id = block.window_id end
        end
        assert(rex.session.new_layer{
          window_id = window_id,
          bounds = { 0.05, 0.05, 0.90, 0.90 },
          focus = true,
          layout = { block = {
            flavor = "com.superlogical.terminal.shell",
            label = "k9s",
            options = { command = { "/bin/sh", "-c", rex.args.cmd }, shell = "none", exit = { on_completion = true } },
          } },
        })' block="$REX_BLOCK" cmd="$cmd" >/dev/null
      ;;
  esac
elif [ -n "${TMUX:-}" ]; then
  case $mode in
    split) exec tmux split-window -h "$cmd" ;;
    popup) exec tmux display-popup -E -w 90% -h 90% "$cmd" ;;
  esac
fi
echo "open.sh: run k9s inside Rex or tmux" >&2
exit 1
