import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { listSaved, readSaved, savedSource } from "../saved.ts";
import { transcriptDir } from "../session.ts";

const save = (parentFile: string, id: string, label: string, reply: string) => {
  const manager = SessionManager.create(tmpdir(), transcriptDir(parentFile), { id, parentSession: parentFile });
  manager.appendSessionInfo(label);
  manager.appendMessage({ role: "user", content: [{ type: "text", text: "task" }], timestamp: Date.now() });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: reply }],
    api: "openai-completions",
    provider: "fixture",
    model: "fixture",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  });
  return manager.getSessionFile() ?? "";
};

test("saved transcripts list newest first, skip retained runs, and replay their messages", async t => {
  const dir = mkdtempSync(join(tmpdir(), "subagents-saved-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const parentFile = join(dir, "parent.jsonl");
  save(parentFile, "run-a", "audit", "first");
  await setTimeout(5);
  save(parentFile, "run-b", "retained", "kept");
  await setTimeout(5);
  const newest = save(parentFile, "run-c", "fix", "done");

  const saved = await listSaved(parentFile, new Set(["run-b"]));
  assert.deepEqual(
    saved.map(run => [run.id, run.label]),
    [
      ["run-c", "fix"],
      ["run-a", "audit"],
    ],
  );
  assert.equal(saved[0]?.file, newest);
  assert.deepEqual(await listSaved(undefined, new Set()), []);

  const source = savedSource(newest, dir);
  assert.deepEqual(
    source.messages().map(message => message.role),
    ["user", "assistant"],
  );
  assert.equal(source.running(), false);

  const view = { render: () => [], invalidate() {}, dispose() {} };
  const snapshot = readSaved(saved[0]!, view);
  assert.equal(snapshot.title, "Subagent · fix");
  assert.equal(snapshot.live, false);
  assert.ok(snapshot.details.some(detail => detail.text === "Run ID: run-c"));
});
