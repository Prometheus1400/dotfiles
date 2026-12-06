import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectEvent, summarize } from "../agent/extensions/session-prs/events.ts";
import { CLEARED, exactPrUrl, replay, STATUS, TRACK, UNTRACK } from "../agent/extensions/session-prs/tracked.ts";
import extension from "../agent/extensions/session-prs/index.ts";

const url = "https://github.com/acme/repo/pull/42";
const fail = [{ conclusion: "FAILURE" }],
  pass = [{ conclusion: "SUCCESS" }];

test("only an exact PR URL is tracked from text", () => {
  assert.equal(exactPrUrl(url), url);
  assert.equal(exactPrUrl(`${url}/files`), undefined);
  assert.equal(exactPrUrl("acme/repo#42"), undefined);
  assert.equal(exactPrUrl("http://github.com/acme/repo/pull/42"), undefined);
});

test("tracked PRs replay from branch entries, newest first", () => {
  const other = "https://github.com/acme/repo/pull/7";
  const custom = (customType, data) => ({ type: "custom", customType, data });
  const tracked = replay([
    custom(TRACK, { url }),
    custom(CLEARED),
    custom(TRACK, { url: other }),
    custom(TRACK, { url: "not a url" }),
    custom(TRACK, { url }),
    custom(TRACK, { url: "https://GitHub.com/acme/repo/pull/42" }),
    custom(UNTRACK, { url: other }),
    { type: "custom_message", customType: STATUS, details: { url, event: "merged" } },
    null,
  ]);
  assert.deepEqual(tracked.urls, ["https://GitHub.com/acme/repo/pull/42"]);
  assert.deepEqual([...tracked.notified], [`${url}|merged`]);
});

test("detectEvent", () => {
  assert.equal(detectEvent({ state: "MERGED" }), "merged");
  assert.equal(detectEvent({ state: "CLOSED" }), "closed");
  assert.equal(detectEvent({ state: "OPEN", statusCheckRollup: fail }), undefined);
  assert.equal(detectEvent({ state: "OPEN", reviewDecision: "CHANGES_REQUESTED" }), undefined);
  assert.match(
    summarize(url, { title: "T", state: "OPEN", statusCheckRollup: pass, reviewDecision: "APPROVED" }),
    /acme\/repo#42 · open · CI passed · review: approved · T/,
  );
});

const harness = state => {
  const dir = mkdtempSync(join(tmpdir(), "prs-"));
  writeFileSync(join(dir, "gh"), `#!/bin/sh\ncat "${join(dir, "state.json")}"\n`, { mode: 0o755 });
  const setState = s =>
    writeFileSync(
      join(dir, "state.json"),
      JSON.stringify({ url, title: "A title", isDraft: false, statusCheckRollup: [], reviewDecision: null, ...s }),
    );
  setState(state);
  const oldPath = process.env.PATH;
  process.env.PATH = `${dir}:${oldPath}`;
  const handlers = {},
    entries = [],
    messages = [],
    widgets = [];
  let tool;
  const events = new Map();
  const pi = {
    events: { on: (name, handler) => events.set(name, handler) },
    on: (n, f) => {
      handlers[n] = f;
    },
    registerCommand() {},
    registerMessageRenderer() {},
    registerTool: t => {
      tool = t;
    },
    appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
    sendMessage: (m, o) => messages.push({ m, o }),
  };
  const ctx = {
    cwd: dir,
    mode: "rpc",
    hasUI: true,
    sessionManager: { getBranch: () => entries },
    ui: { setWidget: (_k, w) => widgets.push(w) },
  };
  extension(pi);
  const done = () => {
    process.env.PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  };
  const snapshot = () => {
    let rows;
    events.get("session-prs:v1:snapshot")({ reply: result => (rows = result) });
    return rows;
  };
  return { handlers, entries, messages, widgets, ctx, tool: () => tool, snapshot, setState, done };
};
const tick = () => new Promise(r => setTimeout(r, 150));

test("track, refresh, untrack via tool", async () => {
  const h = harness({ state: "OPEN", baseRefName: "feature/parent", statusCheckRollup: pass, reviewDecision: "REVIEW_REQUIRED" });
  try {
    await h.handlers.session_start({}, h.ctx);
    const t = h.tool();
    await assert.rejects(t.execute("1", { action: "track", url: "bogus" }), /Expected a PR URL/);
    const tracked = await t.execute("1", { action: "track", url: "acme/repo#42" });
    assert.match(tracked.content[0].text, /Tracking acme\/repo#42 · open · CI passed/);
    assert.deepEqual(
      h.entries.map(e => e.customType),
      ["session-prs.track.v1"],
    );
    assert.match(h.widgets.at(-1)[0], /→ feature\/parent · open · CI passed · review required/);
    h.setState({ state: "OPEN", baseRefName: "main", statusCheckRollup: fail, reviewDecision: "APPROVED" });
    const refreshed = await t.execute("2", { action: "refresh" });
    assert.match(refreshed.content[0].text, /CI failed/);
    assert.match(h.widgets.at(-1)[0], /→ main · open · CI failed · approved/);
    assert.deepEqual(h.snapshot(), [{ url, state: "OPEN", ci: "failed", review: "APPROVED" }]);
    assert.equal(h.messages.length, 0);
    const untracked = await t.execute("3", { action: "untrack", url });
    assert.match(untracked.content[0].text, /Stopped tracking/);
    assert.deepEqual(h.snapshot(), []);
    assert.match((await t.execute("4", { action: "refresh" })).content[0].text, /No PRs tracked/);
  } finally {
    h.done();
  }
});

test("an empty gh review decision does not block tracking or refresh", async () => {
  const h = harness({ state: "OPEN", statusCheckRollup: pass, reviewDecision: "" });
  try {
    await h.handlers.session_start({}, h.ctx);
    const t = h.tool();
    const tracked = await t.execute("1", { action: "track", url });
    assert.match(tracked.content[0].text, /Tracking acme\/repo#42 · open · CI passed/);
    assert.doesNotMatch(tracked.content[0].text, /review:/);
    h.setState({ state: "OPEN", statusCheckRollup: fail, reviewDecision: "" });
    const refreshed = await t.execute("2", { action: "refresh", url });
    assert.match(refreshed.content[0].text, /CI failed/);
  } finally {
    h.done();
  }
});

test("malformed gh metadata is treated as a failed fetch", async () => {
  const malformed = [
    { title: 42 },
    { state: "UNKNOWN" },
    { isDraft: "false" },
    { statusCheckRollup: "pending" },
    { statusCheckRollup: [{}] },
    { reviewDecision: "UNKNOWN" },
  ];
  for (const invalid of malformed) {
    const h = harness({ state: "OPEN", isDraft: false, statusCheckRollup: pass, reviewDecision: "REVIEW_REQUIRED", ...invalid });
    try {
      await h.handlers.session_start({}, h.ctx);
      await assert.rejects(h.tool().execute("1", { action: "track", url }), /Could not read/u);
      assert.deepEqual(h.entries, []);
    } finally {
      h.done();
    }
  }
});

test("merge nudge fires once and survives restore", async () => {
  const h = harness({ state: "OPEN", statusCheckRollup: pass });
  try {
    await h.handlers.session_start({}, h.ctx);
    await h.tool().execute("1", { action: "track", url });
    h.setState({ state: "MERGED" });
    h.handlers.session_tree({}, h.ctx);
    await tick();
    h.handlers.session_tree({}, h.ctx);
    await tick();
    assert.equal(h.messages.length, 1);
    assert.equal(h.messages[0].m.customType, "session-prs.status.v1");
    assert.match(h.messages[0].m.content, /merged.*untrack/);
    assert.equal(h.messages[0].o.deliverAs, "nextTurn");
    // A persisted nudge suppresses repeats after reload.
    h.entries.push({ type: "custom_message", customType: "session-prs.status.v1", details: h.messages[0].m.details });
    const h2 = h;
    h2.messages.length = 0;
    await h.handlers.session_shutdown({}, h.ctx);
    await h.handlers.session_start({}, h.ctx);
    await tick();
    assert.equal(h.messages.length, 0);
  } finally {
    h.done();
  }
});

test("gh pr create output starts tracking", async () => {
  const h = harness({ state: "OPEN", statusCheckRollup: pass });
  try {
    await h.handlers.session_start({}, h.ctx);
    const result = {
      toolName: "bash",
      isError: false,
      input: { command: "gh pr create --fill" },
      content: [{ type: "text", text: `Creating...\n${url}\n` }],
    };
    await h.handlers.tool_result(result);
    assert.deepEqual(
      h.entries.map(e => e.data?.url),
      [url],
    );
    await h.handlers.tool_result(result);
    assert.equal(h.entries.length, 1);
    await h.handlers.tool_result({ ...result, input: { command: "gh pr view" } });
    assert.equal(h.entries.length, 1);
  } finally {
    h.done();
  }
});
