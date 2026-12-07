require("kaleb.set")
require("kaleb.remap")
require("kaleb.commands")
require("kaleb.autosave")
require("kaleb.folds")
require("kaleb.views")
require("kaleb.lazy")
-- Apply project overrides after startup plugins have loaded.
local project_setup = vim.fn.getcwd() .. "/.nvim/setup.lua"
if not vim.g.git_review and vim.fn.filereadable(project_setup) == 1 then
  dofile(project_setup)
end
