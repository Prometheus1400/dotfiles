# Source in Pi's command shell so PATH changes and the parent PID check happen there.
if [ -n "${PI_SESSION_PRS_DIR:-}" ]; then
  if [ -n "${PI_SESSION_PRS_PID:-}" ] && [ "$PI_SESSION_PRS_PID" = "${PPID:-}" ]; then
    PATH="$PI_SESSION_PRS_BIN:$PATH"
  else
    # Drop the inherited receipt destination and every copy of its PATH entry.
    PATH=$(/usr/bin/awk 'BEGIN {
      shim = ENVIRON["PI_SESSION_PRS_BIN"]
      count = split(ENVIRON["PATH"], entries, ":")
      for (i = 1; i <= count; i++) if (entries[i] != shim) {
        if (kept++) printf ":"
        printf "%s", entries[i]
      }
    }')
    unset PI_SESSION_PRS_DIR PI_SESSION_PRS_BIN PI_SESSION_PRS_PID
  fi
  export PATH
fi
