#!/usr/bin/env bash

# Optional calendar name; keep it in the environment or a local config file.
event_config="$HOME/.config/sketchybar/events.local.sh"
[[ -r "$event_config" ]] && source "$event_config"

sketchybar_events_ready() {
    [[ -n "${SKETCHYBAR_EVENT_CALENDAR:-}" && -r "$PLUGIN_DIR/upcoming_events.py" ]] &&
        command -v python3 >/dev/null && sketchybar_calendar_cli >/dev/null
}

sketchybar_calendar_cli() {
    command -v icalBuddy || command -v icalbuddy
}
