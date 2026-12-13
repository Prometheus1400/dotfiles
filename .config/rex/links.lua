-- Find web links in a terminal's HTML dump (Rex's "html" format), newest first.
-- OSC 8 hyperlinks (<a href>) and URLs printed as plain text both count.
local M = {}

local named_entities = { lt = "<", gt = ">", quot = '"', apos = "'", nbsp = " ", amp = "&" }

local function codepoint(code)
  if not code or code > 0x10ffff or (code >= 0xd800 and code <= 0xdfff) then return nil end
  if code < 0x80 then return string.char(code) end
  local last = 0x80 + code % 0x40
  code = math.floor(code / 0x40)
  if code < 0x20 then return string.char(0xc0 + code, last) end
  local middle = 0x80 + code % 0x40
  code = math.floor(code / 0x40)
  if code < 0x10 then return string.char(0xe0 + code, middle, last) end
  return string.char(0xf0 + math.floor(code / 0x40), 0x80 + code % 0x40, middle, last)
end

local function unescape(text)
  return (text:gsub("&([#%w]+);", function(entity)
    local hex = entity:match("^#[xX](%x+)$")
    local decimal = entity:match("^#(%d+)$")
    if hex then return codepoint(tonumber(hex, 16)) end
    if decimal then return codepoint(tonumber(decimal)) end
    return named_entities[entity]
  end))
end

local closers = { [")"] = "(", ["]"] = "[", ["}"] = "{" }

local function count(text, char)
  return select(2, text:gsub("%" .. char, ""))
end

-- Drop what a sentence adds after a URL: punctuation, or a bracket it didn't open.
local function trim(url)
  while true do
    local last = url:sub(-1)
    if last:find("^[%.,;:!%?'\"*_~]$") then
      url = url:sub(1, -2)
    elseif closers[last] and count(url, last) > count(url, closers[last]) then
      url = url:sub(1, -2)
    else
      return url
    end
  end
end

-- The text of the lines that show on a screen of the given size, which is
-- the last ones: a line that wraps takes as many rows as it needs. A line is
-- measured without the URLs that stand behind OSC 8 labels.
local function visible_lines(text, screen)
  local lines = {}
  local body = text:gsub("\n$", "")
  body = body .. "\n"
  for line in body:gmatch("(.-)\n") do lines[#lines + 1] = line end
  local first, used = #lines + 1, 0
  while first > 1 and used < screen.rows do
    first = first - 1
    local shown = lines[first]:gsub("\1[^\2]*\2", ""):gsub("[\2\3]", "")
    local width = select(2, shown:gsub("[^\128-\191]", ""))
    used = used + math.max(1, math.ceil(width / screen.columns))
  end
  return table.concat(lines, "\n", first)
end

-- Returns { { url = ..., label = ... }, ... }, the most recent first. label is
-- the text of an OSC 8 hyperlink when it differs from the URL. With screen =
-- { rows = ..., columns = ... }, only what shows on a screen that size counts,
-- not the scrollback above it.
function M.extract(html, screen)
  -- Keep explicit destinations out of the plain-text scan. Their markers
  -- preserve screen order while only the visible labels contribute to width.
  local anchors = {}
  html = html:gsub('<a href="([^"]*)">(.-)</a>', function(href, label)
    local url = unescape(href)
    if not url:find("^https?://[^/?#]+") or url:find("[%s%c]") then return label end
    local plain = unescape((label:gsub("<[^>]*>", "")))
    anchors[#anchors + 1] = { url = url, label = plain ~= url and plain:find("%S") and plain or nil }
    return "\1" .. #anchors .. "\2" .. label .. "\3"
  end)
  html = html:gsub("<br%s*/?>", "\n"):gsub("<[^>]*>", "")
  local text = unescape(html)
  if screen and screen.rows and screen.columns and screen.columns > 0 then
    text = visible_lines(text, screen)
  end

  local found, seen = {}, {}
  local function add(link)
    if not seen[link.url] then
      seen[link.url] = #found + 1
      found[#found + 1] = link
    elseif link.label then
      local earlier = found[seen[link.url]]
      earlier.label = earlier.label or link.label
    end
  end
  local function scan_plain(segment)
    for candidate in segment:gmatch("https?://[^%s<>\"'`%c\128-\255]+") do
      local url = trim(candidate)
      if url:find("^https?://[^/?#]+") then add({ url = url }) end
    end
  end
  local next_plain = 1
  for start, id, after in text:gmatch("()\1(%d+)\2[^\3]*\3()") do
    scan_plain(text:sub(next_plain, start - 1))
    local link = anchors[tonumber(id)]
    if link then add(link) end
    next_plain = after
  end
  scan_plain(text:sub(next_plain))
  -- Newest first: the screen's bottom is where the action is.
  local reversed = {}
  for index = #found, 1, -1 do reversed[#reversed + 1] = found[index] end
  return reversed
end

-- A URL for something listening on the session's host, rather than a remote site.
function M.is_local(url)
  local authority = url:match("^https?://([^/?#]*)") or ""
  authority = authority:gsub("^[^@]*@", "")
  local host = authority:match("^(%[[^%]]*%])") or authority:match("^([^:]*)")
  if not host then return false end
  host = host:lower()
  return host == "localhost" or host == "127.0.0.1" or host == "0.0.0.0"
    or host == "[::1]" or host == "[::]" or host:find("%.localhost$") ~= nil
end

return M
