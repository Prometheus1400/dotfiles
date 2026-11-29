-- Persist fold state for real file buffers across buffer switches and restarts.
vim.opt.viewoptions = { "folds" }
-- Keep earlier block/LSP fold states separate from code folds.
vim.opt.viewdir = vim.fn.stdpath("state") .. "/view-functions"
vim.fn.mkdir(vim.o.viewdir, "p")

local group = vim.api.nvim_create_augroup("PersistFolds", { clear = true })

local function is_file_buffer(buf)
  return vim.api.nvim_buf_is_valid(buf)
    and vim.bo[buf].buftype == ""
    and vim.api.nvim_buf_get_name(buf) ~= ""
end

local function restore_view()
  local name = vim.fn.fnamemodify(vim.api.nvim_buf_get_name(0), ":~")
    :gsub("=", "=="):gsub("/", "=+") .. "="
  local path = vim.o.viewdir .. "/" .. name
  if vim.fn.filereadable(path) == 0 then
    return
  end
  -- Keep the configured provider when loading older views.
  local lines = vim.tbl_filter(function(line)
    return not line:match("^setlocal foldmethod=") and not line:match("^setlocal foldexpr=")
  end, vim.fn.readfile(path))
  -- zR saves the old maximum depth; new scope types should still start open.
  for i, line in ipairs(lines) do
    local level = line:match("^setlocal foldlevel=(%d+)$")
    if level and tonumber(level) > 0 then
      lines[i] = "setlocal foldlevel=99"
    end
  end
  vim.fn.writefile(lines, path)
  local view = vim.fn.winsaveview()
  vim.cmd("silent! loadview")
  vim.fn.winrestview(view)
end

local function save_view()
  if not is_file_buffer(vim.api.nvim_get_current_buf()) then
    return
  end
  vim.cmd("silent! mkview")
end

vim.api.nvim_create_autocmd("BufWinLeave", {
  group = group,
  desc = "Save fold state for this file",
  callback = function()
    save_view()
  end,
})

vim.api.nvim_create_autocmd("BufWinEnter", {
  group = group,
  desc = "Restore saved fold state for this file",
  callback = function(args)
    if is_file_buffer(args.buf) then
      -- Files without a saved view start open; saved manual choices still restore.
      vim.wo.foldlevel = 99
      restore_view()
    end
  end,
})

vim.api.nvim_create_autocmd("VimLeavePre", {
  group = group,
  desc = "Save fold state in all visible file windows before quitting",
  callback = function()
    for _, win in ipairs(vim.api.nvim_list_wins()) do
      vim.api.nvim_win_call(win, save_view)
    end
  end,
})
