import assert from "node:assert/strict";
import test from "node:test";
import type { Change } from "../changes.ts";
import { describeChange, firstChangedLine, plural } from "../changes.ts";
import { isVim, nvimScript, resolveEditor } from "../editor.ts";
import { treeNodes } from "../tree.ts";

const change = (path: string, writes = 0, edits = 1, line = 1): Change => ({ path, writes, edits, line });

test("firstChangedLine reads the first added or removed hunk line", () => {
  assert.equal(firstChangedLine(" 28 context\n-32 old\n+31 new"), 32);
  assert.equal(firstChangedLine("no hunk"), 1);
  assert.equal(firstChangedLine(undefined), 1);
});

test("describeChange names writes and edits", () => {
  assert.equal(describeChange(change("/a", 1, 0)), "write");
  assert.equal(describeChange(change("/a", 2, 1)), "2 writes, 1 edit");
  assert.equal(plural(1, "file"), "1 file");
});

test("treeNodes collapse single-child folders and sort siblings", () => {
  const home = "/home/me";
  const nodes = treeNodes(
    [change("/home/me/proj/src/b.ts", 0, 2, 14), change("/home/me/proj/src/a.ts", 1, 0, 1), change("/opt/other/c.ts", 0, 1, 3)],
    home,
  );
  assert.deepEqual(
    nodes.map(({ name, parent, path, line, label }) => ({ name, parent, path, line, label })),
    [
      { name: "/opt/other/", parent: undefined, path: undefined, line: undefined, label: undefined },
      { name: "c.ts", parent: 0, path: "/opt/other/c.ts", line: 3, label: "1 edit" },
      { name: "~/proj/src/", parent: undefined, path: undefined, line: undefined, label: undefined },
      { name: "a.ts", parent: 2, path: "/home/me/proj/src/a.ts", line: 1, label: "write" },
      { name: "b.ts", parent: 2, path: "/home/me/proj/src/b.ts", line: 14, label: "2 edits" },
    ],
  );
  assert.equal(nodes[0]?.last, false);
  assert.equal(nodes[2]?.last, true);
  assert.equal(nodes[3]?.last, false);
  assert.equal(nodes[4]?.last, true);
});

test("a folder that also holds files is not collapsed through", () => {
  const nodes = treeNodes([change("/repo/dir/file.ts"), change("/repo/dir/nested/deep.ts")], "/elsewhere");
  assert.deepEqual(
    nodes.map(node => node.name),
    ["/repo/dir/", "nested/", "deep.ts", "file.ts"],
  );
});

test("resolveEditor prefers the dedicated variable, then EDITOR, then the configured fallback", () => {
  assert.equal(resolveEditor({ PI_CHANGED_EDITOR: "hx", EDITOR: "vim" }, "nvim"), "hx");
  assert.equal(resolveEditor({ EDITOR: "code" }, "nvim"), "code");
  assert.equal(resolveEditor({}, "emacs"), "emacs");
});

test("vim-family editors get the tree script and the configured keymap", () => {
  assert.equal(isVim("nvim"), true);
  assert.equal(isVim("/usr/bin/vim"), true);
  assert.equal(isVim("vi"), true);
  assert.equal(isVim("code"), false);
  assert.equal(isVim("nvim -d"), false);
  const script = nvimScript("<leader>tc");
  assert.match(script, /vim\.keymap\.set\("n", "<leader>tc", tree/);
  assert.match(nvimScript('a"b'), /vim\.keymap\.set\("n", "a\\"b", tree/);
});
