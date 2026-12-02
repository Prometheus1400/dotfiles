import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAgentSettings } from "../config.ts";
import { createRunRegistry } from "../registry.ts";
import { describeRunStatus } from "../status.ts";

const setup = (maxLiveRuns = 4, maxDepth = 2, now?: () => number) => {
  const disposed: string[] = [];
  const registry = createRunRegistry<string>({
    maxLiveRuns,
    maxDepth,
    now,
    dispose: async session => {
      disposed.push(session);
    },
    onError: error => {
      throw error;
    },
  });
  const input = { agent: "delegate", label: "Check tests", task: "Run the tests", cwd: "/tmp", background: true };
  return { registry, disposed, input };
};
const activity = { status: "Thinking…", output: [] };

test("runtime and preview settings have validated defaults and overrides", () => {
  const read = (agents: unknown) => parseAgentSettings({ agents });
  assert.deepEqual(read(undefined), {
    value: {
      maxDepth: 2,
      maxLiveRuns: 4,
      maxRetainedRuns: 20,
      activityWidget: { maxRuns: 3, outputLayout: "off", stackedPreviewLines: 3 },
    },
    problems: [],
  });
  assert.deepEqual(
    read({
      maxLiveRuns: 7,
      maxDepth: 3,
      maxRetainedRuns: 5,
      activityWidget: { maxRuns: 2, outputLayout: "inline", stackedPreviewLines: 5 },
    }).value,
    {
      maxDepth: 3,
      maxLiveRuns: 7,
      maxRetainedRuns: 5,
      activityWidget: { maxRuns: 2, outputLayout: "inline", stackedPreviewLines: 5 },
    },
  );
  assert.equal(read({ defaultModel: " p/m " }).value.defaultModel, "p/m");
  assert.equal("defaultModel" in read({}).value, false);
  for (const invalid of [
    { defaultModel: "" },
    { defaultModel: " " },
    { defaultModel: 3 },
    { maxLiveRuns: 0 },
    { maxDepth: 2.5 },
    { activityWidget: { stackedPreviewLines: 6 } },
    { activityWidget: { outputLayout: "hidden" } },
    { activityWidget: { maxRuns: 0 } },
    { maxRetainedRuns: -1 },
    { activityWidget: null },
    { unknown: true },
  ]) {
    const { value, problems } = read(invalid);
    assert.equal(problems.length, 1, JSON.stringify(invalid));
    assert.deepEqual(value, read({}).value);
  }
});

test("reserves slots during startup and while waiting, and enforces depth and ownership", async () => {
  const { registry, input } = setup(3);
  const parent = registry.start(input);
  registry.attach(parent.id, parent.attempt, "parent", activity);
  assert.throws(() => registry.start({ ...input, parentId: parent.id }), /foreground/);
  const child = registry.start({ ...input, parentId: parent.id, background: false });
  assert.equal(child.depth, 2);
  registry.attach(child.id, child.attempt, "child", activity);
  assert.throws(() => registry.start({ ...input, parentId: child.id, background: false }), /depth is 2/);
  assert.throws(() => registry.stop(child.id), /No child agent/);
  registry.wait(child.id, child.attempt, { id: "question", text: "Which test?", finish: () => {} });
  registry.start(input);
  assert.throws(() => registry.start(input), /All 3 agent slots/);
  await registry.shutdown();
});

test("stop cascades, resolves a waiting child once, and cannot be undone by late completion", async () => {
  const { registry, input, disposed } = setup();
  const parent = registry.start(input);
  registry.attach(parent.id, parent.attempt, "parent", activity);
  const child = registry.start({ ...input, parentId: parent.id, background: false });
  registry.attach(child.id, child.attempt, "child", activity);
  const answers: Array<string | undefined> = [];
  registry.wait(child.id, child.attempt, { id: "question", text: "Which test?", finish: answer => answers.push(answer) });
  assert.equal(registry.stop(parent.id), true);
  assert.equal(registry.reply("question", "too late"), false);
  assert.deepEqual(answers, [undefined]);
  assert.equal(registry.complete(child.id, child.attempt, { state: "done", result: "too late" }), false);
  assert.equal(registry.get(child.id)?.state, "stopped");
  assert(parent.attempt.controller.signal.aborted && child.attempt.controller.signal.aborted);
  await registry.shutdown();
  assert.deepEqual(disposed, ["child", "parent"]);
});

test("resume reuses a session with a fresh attempt and rejects stale events", async () => {
  const { registry, input, disposed } = setup();
  const run = registry.start(input);
  registry.attach(run.id, run.attempt, "session", activity);
  const answers: Array<string | undefined> = [];
  registry.wait(run.id, run.attempt, { id: "question", text: "Which test?", finish: answer => answers.push(answer) });
  assert.equal(registry.reply("question", "focused"), true);
  assert.equal(registry.reply("question", "duplicate"), false);
  assert.deepEqual(answers, ["focused"]);
  registry.complete(run.id, run.attempt, { state: "done", result: "done" });
  const resumed = registry.resume(run.id);
  assert.equal(resumed.session, "session");
  assert.notEqual(resumed.attempt, run.attempt);
  assert.equal(registry.complete(run.id, run.attempt, { state: "failed", error: "late" }), false);
  await registry.shutdown();
  assert.deepEqual(disposed, ["session"]);
  assert.throws(() => registry.start(input), /closed/);
});

test("status reports observed activity, bounded previews, and fresh timing on resume", async () => {
  let now = 100;
  const { registry, input } = setup(4, 2, () => now);
  const run = registry.start(input);
  const describe = (includeOutput = false) => describeRunStatus(registry.own(run.id), now, includeOutput);
  assert.match(describe(), /starting[\s\S]*No activity observed yet/);
  registry.attach(run.id, run.attempt, "session", activity);
  now = 2_100;
  registry.update(run.id, run.attempt, {
    status: "bash",
    activeTools: [{ name: "bash", startedAt: 1_100 }],
    lastOutputAt: now,
    output: ["old line", "two", "three", "four", "five", "\x1b[31m" + "a".repeat(1_000)],
  });
  now = 65_100;
  assert.match(describe(), /Elapsed: 1m 5s\nActive tools: bash \(1m 4s\)\nLast activity: 1m 3s ago\nLast output: 1m 3s ago$/);
  assert.doesNotMatch(describe(true), /old line|\x1b|a{512}/);
  assert.match(describe(true), /two\nthree\nfour\nfive\na+…$/);
  registry.complete(run.id, run.attempt, { state: "done", result: "not repeated" });
  now += 2_000;
  assert.match(describe(), /Duration: 1m 5s$/);
  assert.doesNotMatch(describe(), /Active tools|not repeated/);
  registry.resume(run.id);
  assert.match(describe(true), /running \(Thinking…\)[\s\S]*Elapsed: 0s\nNo activity observed yet\nNo output observed$/);
  await registry.shutdown();
});

test("shutdown disposes late startup and only retains the 20 latest results", async () => {
  const { registry, input, disposed } = setup();
  for (let i = 0; i < 21; i++) {
    const run = registry.start(input);
    registry.attach(run.id, run.attempt, String(i), activity);
    registry.complete(run.id, run.attempt, { state: "done", result: "done" });
  }
  assert.equal(registry.snapshot().length, 20);
  const starting = registry.start(input);
  await registry.shutdown();
  assert.equal(registry.attach(starting.id, starting.attempt, "late", activity), false);
  await registry.shutdown();
  assert.equal(disposed.length, 22);
  assert.equal(new Set(disposed).size, 22);
});
