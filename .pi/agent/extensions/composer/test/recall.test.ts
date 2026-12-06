import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { fakeCtx, fakePi } from "../../../../tests/fake-pi.ts";
import { createHistory, readPrompts } from "../recall-history.ts";

test("wider prompt recall loads session metadata on demand and shares it between scopes", async t => {
  const list = t.mock.method(SessionManager, "listAll", async () => []);
  const pi = fakePi();
  const exec = t.mock.method(pi, "exec");
  const cwd = tmpdir();
  const ctx = fakeCtx({ cwd, sessionManager: { getSessionDir: () => undefined, getSessionFile: () => undefined } });
  const prompts = [{ text: "current prompt", cwd, time: 1 }];
  const history = createHistory(pi, ctx, prompts, 4, new AbortController().signal);
  assert.equal(list.mock.callCount(), 0);
  assert.equal(exec.mock.callCount(), 0);

  const result = { prompts, inRepo: false };
  assert.deepEqual(await Promise.all([history.load("repo"), history.load("all")]), [result, result]);
  assert.equal(list.mock.callCount(), 1);
  assert.equal(exec.mock.callCount(), 1);
});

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
