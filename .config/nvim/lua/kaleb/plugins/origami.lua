return {
  {
    "chrisgrieser/nvim-origami",
    event = "VeryLazy",
    opts = {
      pauseFoldsOnSearch = false,
      useLspFoldsWithTreesitterFallback = {
        enabled = false,
      },
      autoFold = {
        enabled = false,
      },
      foldKeymaps = {
        -- Keep folding keys in kaleb.folds; leave h, l, ^, and $ alone.
        setup = false,
      },
    },
    init = function()
      vim.opt.foldlevel = 99
      vim.opt.foldlevelstart = 99
    end,
  },
}
