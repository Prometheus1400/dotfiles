local M = {}

function M.setup_buffer(buf)
  if vim.bo[buf].buftype ~= "" then
    return
  end
  local ok, parser = pcall(vim.treesitter.get_parser, buf)
  local lang = ok and parser and parser:lang()
  if not lang or not vim.treesitter.query.get(lang, "folds") then
    vim.wo.foldmethod = "indent"
    vim.wo.foldexpr = "0"
    return
  end
  -- Use each language's standard folds, including nested blocks and expressions.
  -- Parse before restoring views so their fold commands have ranges to act on.
  parser:parse()
  vim.wo.foldmethod = "expr"
  vim.wo.foldexpr = "v:lua.vim.treesitter.foldexpr()"
end

vim.opt.foldlevel = 99
vim.opt.foldlevelstart = 99
vim.api.nvim_create_autocmd({ "FileType", "BufWinEnter" }, {
  group = vim.api.nvim_create_augroup("CodeFolds", { clear = true }),
  callback = function(args)
    M.setup_buffer(args.buf)
  end,
})

vim.keymap.set("n", "zf", "za", { noremap = true, desc = "Toggle enclosing scope" })
vim.keymap.set("n", "zM", "zM", { noremap = true, desc = "Fold all scopes" })
vim.keymap.set("n", "zR", "zR", { noremap = true, desc = "Unfold all scopes" })

return M
