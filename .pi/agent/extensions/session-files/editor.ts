// Launch the session's changed files. n?vim gets a docked Snacks tree and a quickfix list; other editors get the paths.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Change } from "./changes.ts";
import { treeNodes } from "./tree.ts";

/** Loaded with `nvim -S`. The keymap is the one from settings. */
export const nvimScript = (treeKey: string): string => `
local nodes = vim.json.decode(table.concat(vim.fn.readfile(vim.g.pi_changed_data), "\\n"))
local items, qf = {}, {}
for _, n in ipairs(nodes) do
  local item = { text = n.name, name = n.name, label = n.label, last = n.last }
  if n.parent then item.parent = items[n.parent + 1] end
  if n.path then
    item.file = n.path
    item.pos = { n.line, 0 }
    table.insert(qf, { filename = n.path, lnum = n.line, col = 1, text = n.name .. "  " .. n.label })
  else
    item.dir = true
  end
  items[#items + 1] = item
end
vim.fn.setqflist({}, " ", { title = "pi changes", items = qf })

local function tree()
  Snacks.picker.pick({
    title = "pi changes",
    items = items,
    focus = "list",
    auto_close = false,
    jump = { close = false },
    layout = { preset = "sidebar", preview = false, hidden = { "input" } },
    matcher = { sort_empty = false, fuzzy = false },
    format = function(item, picker)
      local ret = Snacks.picker.format.tree(item, picker)
      if item.dir then
        ret[#ret + 1] = { item.name, "Directory" }
      else
        local icon, hl = Snacks.util.icon(item.name, "file")
        ret[#ret + 1] = { icon .. " ", hl }
        ret[#ret + 1] = { item.name }
        ret[#ret + 1] = { "  " .. item.label, "Comment" }
      end
      return ret
    end,
    confirm = function(picker, item, action)
      if item and not item.dir then Snacks.picker.actions.jump(picker, item, action) end
    end,
  })
end
vim.api.nvim_create_user_command("PiChanged", tree, { desc = "Files changed in the pi session" })
vim.keymap.set("n", ${JSON.stringify(treeKey)}, tree, { desc = "pi changed files" })

vim.cmd("cfirst")
vim.schedule(tree)
`;

/** `$PI_CHANGED_EDITOR`, then `$EDITOR`, then `fallback`. */
export const resolveEditor = (env: Readonly<Record<string, string | undefined>>, fallback: string): string =>
  env.PI_CHANGED_EDITOR ?? env.EDITOR ?? fallback;

export const isVim = (editor: string): boolean => /(^|\/)n?vim?$/.test(editor);

export const editorCommand = (
  changes: readonly Change[],
  dir: string,
  editor: string,
  treeKey: string,
  home: string,
): [string, string[]] => {
  if (!isVim(editor)) return [editor, changes.map(change => change.path)];
  const dataFile = join(dir, "changes.json");
  const scriptFile = join(dir, "changed.lua");
  writeFileSync(dataFile, JSON.stringify(treeNodes(changes, home)));
  writeFileSync(scriptFile, nvimScript(treeKey));
  return [editor, ["--cmd", `let g:pi_changed_data = ${JSON.stringify(dataFile)}`, "-S", scriptFile]];
};

export type EditorRun = { readonly code: number | null; readonly error?: string };

/**
 * Run the editor in its own foreground process group (`bash -m`), so the terminal sees the editor
 * rather than Pi. `suspend` runs before the spawn and `resume` after it exits.
 */
export const runEditor = (cmd: string, args: readonly string[], cwd: string, suspend: () => void, resume: () => void): Promise<EditorRun> =>
  new Promise(resolve => {
    suspend();
    const child = spawn("bash", ["-m", "-c", '"$@"; exit $?', "bash", cmd, ...args], { stdio: "inherit", cwd });
    let settled = false;
    const finish = (run: EditorRun) => {
      if (settled) return;
      settled = true;
      resume();
      resolve(run);
    };
    child.on("exit", code => finish({ code }));
    child.on("error", error => finish({ code: null, error: error.message }));
  });
