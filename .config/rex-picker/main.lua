-- rex-picker entry point: tmux-picker's main with Rex wording, so the same views
-- and plugins in ~/.config/tmux-picker run against the Rex server.
--
-- It also answers init.lua's native picker (rex.ui.pick), which has no terminal:
--   items VIEW          the view's rows as JSON items, ready for rex.ui.pick
--   accept KIND TARGET  run a row's accept handler
--   query VIEW TEXT     run the view's handler for typed text (create, connect)
--   action NAME TARGET [KIND VIEW]  run a registered action on a row
-- Failures print the message to stderr and exit 1.
local views = require("tmux_picker.views")
local definition = views.definition
views.definition = function(id)
	local view = definition(id)
	if view and id == "sessions" then
		view.label = "sessions"
	end
	return view
end

local native = { items = true, accept = true, query = true, action = true }

if native[arg[1] or ""] then
	local json = require("tmux_picker.json")
	local loader = require("tmux_picker.loader")
	local registry = require("tmux_picker.registry")
	local util = require("tmux_picker.util")

	-- Plugins copy util.emit into their context when they load, so collect rows
	-- by replacing it first.
	local rows = {}
	util.emit = function(row)
		rows[#rows + 1] = row
	end
	-- There is no terminal to notify, so keep the last message as a failure's reason.
	local last_notice
	util.notify = function(message)
		last_notice = tostring(message)
	end

	loader.configure()
	views.register_kinds()
	loader.plugins()

	local icons = {
		project = "folder",
		["archived-project"] = "package",
		agent = "terminal",
		session = "server",
		window = "code",
		pane = "terminal",
		directory = "folder",
	}

	-- Rows are drawn for fzf: ANSI colors, Nerd Font glyphs, padding.
	local function plain(text)
		text = tostring(text or ""):gsub("\27%[[0-9;]*m", "")
		text = text:gsub("[\238\239][\128-\191][\128-\191]", ""):gsub("\243[\128-\191][\128-\191][\128-\191]", "")
		return (text:gsub("%s+", " "):gsub("^ ", ""):gsub(" $", ""))
	end

	local function item(row)
		local title = plain(row.name)
		if row.kind == "project" or row.kind == "archived-project" then
			title = util.basename(row.target) or title
		end
		local subtitle = plain(row.extra)
		if #subtitle > 100 then
			subtitle = subtitle:sub(1, 100):gsub(" [^ ]*$", "") .. " …"
		end
		return {
			id = row.kind .. "\t" .. row.target,
			title = title,
			subtitle = subtitle ~= "" and subtitle or nil,
			icon = icons[row.kind] or "document",
		}
	end

	local command, argument, text = arg[1], arg[2] or "", arg[3] or ""
	if command == "items" then
		local view = registry.view(argument)
		if not view then
			util.die("unknown view " .. argument)
		end
		view.list()
		local items = {}
		for _, row in ipairs(rows) do
			if row.target and row.target ~= "" then
				items[#items + 1] = item(row)
			end
		end
		io.write(json.encode(items), "\n")
	elseif command == "accept" then
		local handler = registry.kind(argument)
		if not (handler and handler.accept) then
			util.die("nothing to do for " .. argument)
		end
		handler.accept({ kind = argument, target = text })
	elseif command == "action" then
		local action = registry.action(argument)
		if not action then
			util.die("unknown action " .. argument)
		end
		local run = type(action) == "function" and action or action.run
		local result = run({ kind = arg[4] or "session", target = text, query = "" }, arg[5] or "sessions")
		-- Actions report failure as a peach-colored notice for the fzf header.
		if type(result) == "table" and tostring(result.notice or ""):find(require("tmux_picker.config").colors.peach, 1, true) then
			util.die(plain(result.notice) .. (last_notice and (": " .. last_notice) or ""))
		end
	else
		local view = registry.view(argument)
		if not (view and view.query) then
			util.die(argument .. " takes no typed text")
		end
		view.query(text)
	end
	os.exit(0)
end

dofile(assert(os.getenv("TMUX_PICKER_ROOT"), "TMUX_PICKER_ROOT is not set") .. "/lua/tmux_picker/main.lua")
