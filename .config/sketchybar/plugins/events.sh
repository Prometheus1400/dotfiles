#!/usr/bin/env bash

plugin_dir="$(dirname "${BASH_SOURCE[0]}")"
source "$plugin_dir/../variables.sh"
source "$plugin_dir/event-settings.sh"
sketchybar_events_ready || exit 0

text="$(python3 "$plugin_dir/upcoming_events.py" "$SKETCHYBAR_EVENT_CALENDAR")" || exit 0

if [ "$text" = "No Upcoming" ]; then
    sketchybar --set "$NAME" icon="󱁖" label="$text" label.font.size=$FONT_SIZE
else
    sketchybar --set "$NAME" icon="󰃶" label="$text" label.font.size=$FONT_SIZE
fi
