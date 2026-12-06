return {
  {
    "lewis6991/gitsigns.nvim",
    event = "BufReadPre",
    keys = not vim.g.git_review and {
      { "<leader>hp", ":Gitsigns preview_hunk<CR>", desc = "Preview Hunk" },
      { "<leader>hr", ":Gitsigns reset_hunk<CR>", desc = "Reset Hunk" },
      { "<leader>hs", ":Gitsigns stage_hunk<CR>", desc = "Stage Hunk" },
      { "<leader>hd", ":Gitsigns diffthis<CR>", desc = "Diff file" },
      { "[h", ":Gitsigns prev_hunk<CR>", desc = "Hunk Backward" },
      { "]h", ":Gitsigns next_hunk<CR>", desc = "Hunk Forward" },
    } or {},
    config = function()
      require("gitsigns").setup({
        current_line_blame = true,
        current_line_blame_opts = {
          virt_text_priority = 1,
        },
        signcolumn = true, -- Toggle with `:Gitsigns toggle_signs`
        numhl = false, -- Toggle with `:Gitsigns toggle_numhl`
        linehl = false, -- Toggle with `:Gitsigns toggle_linehl`
        word_diff = false, -- Toggle with `:Gitsigns toggle_word_diff`
        preview_config = {
          border = "rounded",
        },
      })
      vim.api.nvim_create_user_command("Blame", "Gitsigns blame<CR>", {})
    end,
  },
  {
    "ruifm/gitlinker.nvim",
    event = "BufReadPre",
    dependencies = "nvim-lua/plenary.nvim",
    opts = {
      mappings = "<leader>cgl",
    },
  }, -- for copying git link to line in buffer
  {
    "sindrets/diffview.nvim",
    dependencies = { "echasnovski/mini.icons" },
    cmd = "DiffviewOpen",
    event = "VeryLazy",
    -- stylua: ignore start
    keys = {
      {"<leader>df", ":DiffviewFileHistory %<CR>", desc = "Diffview File"},
      {"<leader>dr", ":DiffviewFileHistory<CR>", desc = "Diffview Repo"},
      {"<leader>ds", ":DiffviewOpen<CR>", desc = "Diffview status"},
    },
    -- stylua: ignore end
    opts = function()
      local actions = require("diffview.actions")
      local scroll = {
        { "n", "<c-d>", actions.scroll_view(0.25), { desc = "Scroll the diff down" } },
        { "n", "<c-u>", actions.scroll_view(-0.25), { desc = "Scroll the diff up" } },
      }
      local file_panel = {
        { "n", "j", actions.select_next_entry, { desc = "Preview next file" } },
        { "n", "k", actions.select_prev_entry, { desc = "Preview previous file" } },
        unpack(scroll),
      }
      local keymaps = { file_panel = file_panel }

      if vim.g.git_review then
        vim.api.nvim_create_autocmd("VimResized", {
          group = vim.api.nvim_create_augroup("GitReviewLayout", { clear = true }),
          desc = "Keep side-by-side review diffs equally wide",
          callback = function()
            local view = require("diffview.lib").get_current_view()
            if view and view.cur_layout and view.cur_layout.name == "diff2_horizontal" then
              vim.cmd("horizontal wincmd =")
            end
          end,
        })
        keymaps.disable_defaults = true
        vim.list_extend(file_panel, {
          { "n", "<cr>", actions.focus_entry, { desc = "Focus the diff or toggle a folder" } },
          { "n", "h", actions.close_fold, { desc = "Collapse folder" } },
          { "n", "s", actions.toggle_stage_entry, { desc = "Stage or unstage this file" } },
          { "n", "R", actions.refresh_files, { desc = "Refresh changed files" } },
          { "n", "g?", actions.help("file_panel"), { desc = "Show file list shortcuts" } },
        })
        keymaps.view = {
          { "n", "<leader>e", actions.focus_files, { desc = "Focus the file list" } },
          { "n", "<tab>", actions.select_next_entry, { desc = "Preview next file" } },
          { "n", "<s-tab>", actions.select_prev_entry, { desc = "Preview previous file" } },
          { "n", "]h", "]c", { desc = "Jump to next change" } },
          { "n", "[h", "[c", { desc = "Jump to previous change" } },
          { "n", "g?", actions.help("view"), { desc = "Show diff shortcuts" } },
          unpack(scroll),
        }
        keymaps.help_panel = {
          { "n", "<esc>", actions.close, { desc = "Close help" } },
          { "n", "q", actions.close, { desc = "Close help" } },
        }
      else
        vim.list_extend(file_panel, {
          { "n", "<c-f>", false },
          { "n", "<c-b>", false },
        })
      end

      return {
        keymaps = keymaps,
        view = {
          -- Configure the layout and behavior of different types of views.
          -- For more info, see |diffview-config-view.x.layout|.
          merge_tool = {
            layout = "diff3_mixed",
            disable_diagnostics = true,
            winbar_info = true,
          },
        },
      }
    end,
  },
  {
    "NeogitOrg/neogit",
    -- stylua: ignore start
    keys = { { "<leader>gs", function() require("neogit").open() end, desc = "Open Neogit" } },
    -- stylua: ignore end
    dependencies = { "nvim-lua/plenary.nvim", "sindrets/diffview.nvim", "folke/snacks.nvim" },
    config = function()
      require("neogit").setup({
        kind = "replace",
        integrations = {
          diffview = true,
          snacks = true,
        },
        signs = {
          -- { CLOSED, OPENED }
          hunk = { "", "" },
          item = { "▶", "▼" },
          section = { "▶", "▼" },
        },
        status = {
          recent_commit_count = 30,
        },
        commit_editor = {
          kind = "tab",
          show_staged_diff = true,
          staged_diff_split_kind = "auto",
          spell_check = true,
        },
        process_spinner = true,
        graph_style = "kitty",
        sections = {
          untracked = {
            folded = true,
            hidden = false,
          },
        }
      })
      vim.api.nvim_create_autocmd({ "User" }, {
        pattern = {
          "NeogitBranchCheckout",
          "NeogitStatusRefreshed",
          "NeogitPullComplete",
          "NeogitBranchReset",
          "NeogitRebase",
          "NeogitReset",
          "NeogitMerge",
        },
        callback = function()
          vim.cmd("checktime")
        end,
      })
    end,
  },
}
