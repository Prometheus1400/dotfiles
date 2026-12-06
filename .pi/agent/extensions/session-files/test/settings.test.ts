import assert from "node:assert/strict";
import test from "node:test";
import { decodeSection, settingsRows } from "../../lib/settings.ts";
import { changedFilesSettings } from "../config.ts";

test("changedFiles takes its defaults when unset", () => {
  assert.deepEqual(decodeSection(changedFilesSettings, {}).value, { enabled: true, editor: "nvim", nvimTreeKey: "<leader>tc" });
});

test("invalid changedFiles values fall back per key", () => {
  const changed = decodeSection(changedFilesSettings, { changedFiles: { enabled: "no", editor: 1, extra: true } });
  assert.deepEqual(changed.value, { enabled: true, editor: "nvim", nvimTreeKey: "<leader>tc" });
  assert.deepEqual(
    changed.problems.map(problem => problem.split(":")[0]),
    ["changedFiles.extra", "changedFiles.enabled", "changedFiles.editor"],
  );
});

test("settings rows document changedFiles", () => {
  assert.deepEqual(settingsRows(changedFilesSettings), [
    "| `changedFiles.enabled` | `true` | Register `/changed` |",
    '| `changedFiles.editor` | `"nvim"` | Editor when `$PI_CHANGED_EDITOR` and `$EDITOR` are unset |',
    '| `changedFiles.nvimTreeKey` | `"<leader>tc"` | nvim keymap that reopens the changed-files tree |',
  ]);
});
