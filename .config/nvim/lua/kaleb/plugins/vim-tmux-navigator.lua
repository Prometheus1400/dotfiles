return {
  {
    "christoomey/vim-tmux-navigator",
    config = function()
      -- Keep the plugin's tmux behavior when tmux owns this terminal.
      if (vim.env.REX_BLOCK or "") == "" or (vim.env.TMUX or "") ~= "" then
        return
      end

      local rex = vim.env.REX_BIN_DIR and (vim.env.REX_BIN_DIR .. "/rex") or vim.fn.exepath("rex")
      for key, direction in pairs({ h = "Left", j = "Down", k = "Up", l = "Right" }) do
        -- The plugin's normal-mode keymaps already call these commands.
        vim.api.nvim_create_user_command("TmuxNavigate" .. direction, function()
          local window = vim.api.nvim_get_current_win()
          vim.cmd.wincmd(key)
          if vim.api.nvim_get_current_win() == window then
            local output = vim.fn.system({ rex, "focus", direction:lower(), "--wrap" })
            if vim.v.shell_error ~= 0 then
              vim.notify("Rex navigation failed: " .. output, vim.log.levels.WARN)
            end
          end
        end, { force = true, desc = "Navigate Neovim splits, then Rex panes" })
      end
    end,
  },
}
