-- Number Rex tabs the way tmux numbers windows: an unnamed tab shows "1", a
-- named one shows "1: name". Rex labels carry no index, so the number lives in
-- the label: the tab's position, then whatever follows "N: ". Renaming a tab
-- keeps its number, and an empty name goes back to just the number.
--
-- Rex doesn't run rex.on handlers while init.lua loads. Requiring this module
-- starts it again as a detached `rex do --all` watcher
-- (REX_TAB_NUMBERS_WATCHER=1) that registers the handlers. Each config reload
-- replaces the previous watcher. Approach from g4rcez/dotfiles and
-- manishprivet/.dotfiles.
local WATCHER = os.getenv("REX_TAB_NUMBERS_WATCHER") == "1"

if not WATCHER then
  local home = assert(os.getenv("HOME"), "HOME is not set")
  local script = debug.getinfo(1, "S").source:gsub("^@", "")
  if script:sub(1, 1) ~= "/" then script = home .. "/.config/rex/tab-numbers.lua" end
  local state = (os.getenv("XDG_STATE_HOME") or (home .. "/.local/state")) .. "/rex"
  local rex_bin = os.getenv("REX_TAB_NUMBERS_BIN")
    or (home .. "/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex")
  local _, err = rex.exec.start({
    "/bin/sh", "-c", [[
      unset REX_SERVER REX_SESSION REX_BLOCK REX_CLIENT
      mkdir -p "$3" || exit 1
      exec >>"$3/tab-numbers.log" 2>&1
      old=$(cat "$3/tab-numbers.pid" 2>/dev/null)
      if [ -n "$old" ] && ps -p "$old" -o command= | grep -q "$2"; then kill "$old"; fi
      attempt=0
      until "$1" --autostart=false --timeout 1s server status >/dev/null 2>&1; do
        attempt=$((attempt + 1))
        [ "$attempt" -ge 30 ] && { echo "tab-numbers: server not ready"; exit 1; }
        sleep 0.2
      done
      echo $$ >"$3/tab-numbers.pid"
      exec "$1" --autostart=false do "$2" --all
    ]],
    "rex-tab-numbers", rex_bin, script, state,
  }, {
    detach = true,
    stdout = false,
    stderr = false,
    env = {
      REX_TAB_NUMBERS_WATCHER = "1",
      REX_SERVER = false, REX_SESSION = false, REX_BLOCK = false, REX_CLIENT = false,
    },
  })
  if err ~= nil then rex.log("error", "Unable to start the tab numbers watcher: " .. tostring(err)) end
  return
end

-- Rex limits labels to 128 characters, so cut a long name to fit the prefix.
local LIMIT = 128

local function cut(text, limit)
  local count = 0
  for i = 1, #text do
    local b = text:byte(i)
    if b < 128 or b >= 192 then -- the first byte of a UTF-8 character
      count = count + 1
      if count > limit then return text:sub(1, i - 1) end
    end
  end
  return text
end

local attached, numbers = {}, {}

local function renumber(session_id)
  if not attached[session_id] then
    local _, err = rex.session.attach{ session_id = session_id }
    if err ~= nil then return end
    attached[session_id] = true
  end
  local view = rex.session.view{ session_id = session_id }
  if not view then return end
  local previous, current = numbers[session_id] or {}, {}
  for index, window in ipairs(view.windows or {}) do
    local label = window.label or ""
    local name = label:match("^%d+: (.*)$") or label
    -- Remember the bare numbers we assigned so we can distinguish a rename
    -- to a number from an unnamed window that moved to another position.
    local last_number = previous[window.window_id]
    if last_number == nil then last_number = tostring(index) end
    if label == last_number or label:match("^Window %x+$") then
      name = ""
    end
    name = name:gsub("%s+$", "")
    local prefix = index .. ": "
    local want = name == "" and tostring(index) or (prefix .. cut(name, LIMIT - #prefix))
    current[window.window_id] = name == "" and want or false
    -- Only rename on a difference, so the rename events this causes settle.
    if window.label ~= want then
      rex.session.set_window_label{
        session_id = session_id,
        window_id = window.window_id,
        label = want,
      }
    end
  end
  numbers[session_id] = current
end

rex.on("session_view_changed", function(ctx) renumber(ctx.session_id) end)
rex.on("session_created", function(_, ev) renumber(ev.session.session_id) end)

for _, session in ipairs((rex.call("session.list") or {}).sessions or {}) do
  renumber(session.session_id)
end
