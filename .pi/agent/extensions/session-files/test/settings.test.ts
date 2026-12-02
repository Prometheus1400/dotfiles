import assert from "node:assert/strict";
import test from "node:test";
import { decodeSection, settingsRows } from "../../lib/settings.ts";
import { changedFilesSettings, rewindSettings } from "../config.ts";

test("changedFiles and rewind take their defaults when unset", () => {
  assert.deepEqual(decodeSection(changedFilesSettings, {}).value, { enabled: true, editor: "nvim", nvimTreeKey: "<leader>tc" });
  assert.deepEqual(decodeSection(rewindSettings, {}).value, {
    enabled: true,
    maxPrompts: 50,
    maxWrites: 1024,
    maxJournalBytes: 32 * 1024 * 1024,
    previewPageSize: 6,
  });
});

test("invalid rewind and changedFiles values fall back per key", () => {
  const changed = decodeSection(changedFilesSettings, { changedFiles: { enabled: "no", editor: 1, extra: true } });
  assert.deepEqual(changed.value, { enabled: true, editor: "nvim", nvimTreeKey: "<leader>tc" });
  assert.deepEqual(
    changed.problems.map(problem => problem.split(":")[0]),
    ["changedFiles.extra", "changedFiles.enabled", "changedFiles.editor"],
  );

  const rewind = decodeSection(rewindSettings, { rewind: { maxPrompts: 0, maxJournalBytes: 1.5, previewPageSize: 4 } });
  assert.equal(rewind.value.maxPrompts, 50);
  assert.equal(rewind.value.maxJournalBytes, 32 * 1024 * 1024);
  assert.equal(rewind.value.previewPageSize, 4);
  assert.equal(rewind.value.enabled, true);
});

test("settings rows document both sections", () => {
  assert.deepEqual(settingsRows(changedFilesSettings), [
    "| `changedFiles.enabled` | `true` | Register `/changed` |",
    '| `changedFiles.editor` | `"nvim"` | Editor when `$PI_CHANGED_EDITOR` and `$EDITOR` are unset |',
    '| `changedFiles.nvimTreeKey` | `"<leader>tc"` | nvim keymap that reopens the changed-files tree |',
  ]);
  const rows = settingsRows(rewindSettings).map(row => row.split("|")[1]?.trim());
  assert.deepEqual(rows, [
    "`rewind.enabled`",
    "`rewind.maxPrompts`",
    "`rewind.maxWrites`",
    "`rewind.maxJournalBytes`",
    "`rewind.previewPageSize`",
  ]);
});
