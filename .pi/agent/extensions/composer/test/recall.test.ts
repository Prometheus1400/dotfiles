import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeCtx } from "../../../../tests/fake-pi.ts";
import { readPrompts } from "../recall-history.ts";

test("missing prompt history is empty without a warning", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-recall-"));
  const notifications: [string, string][] = [];
  const ctx = fakeCtx({ ui: { notify: (message: string, level: string) => notifications.push([message, level]) } });
  try {
    assert.deepEqual(await readPrompts(join(dir, "missing.jsonl"), dir, new AbortController().signal, ctx), []);
    assert.deepEqual(notifications, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("other prompt history read errors warn and skip the file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prompt-recall-"));
  const notifications: [string, string][] = [];
  const ctx = fakeCtx({ ui: { notify: (message: string, level: string) => notifications.push([message, level]) } });
  try {
    assert.deepEqual(await readPrompts(dir, dir, new AbortController().signal, ctx), []);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0]?.[1], "warning");
    assert.match(notifications[0]?.[0] ?? "", /Could not read prompt history/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
