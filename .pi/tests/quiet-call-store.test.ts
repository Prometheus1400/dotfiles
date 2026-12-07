import assert from "node:assert/strict";
import { test } from "node:test";
import { createCallStore } from "../agent/extensions/quiet-transcript/call-store.ts";
import { readConfig, toolLevel } from "../agent/extensions/quiet-transcript/config.ts";

const tool = (id: string, name = "read") => ({ type: "toolCall", id, name });
const thought = (thinking: string) => ({ type: "thinking", thinking });
const text = (text: string) => ({ type: "text", text });
const assistant = (...content: (ReturnType<typeof tool> | ReturnType<typeof thought> | ReturnType<typeof text>)[]) => ({
  role: "assistant",
  content,
});
const message = (message: ReturnType<typeof assistant>) => ({ type: "message", message });
const observation = (toolCallId: string) => ({
  toolCallId,
  args: { path: "notes.txt" },
  cwd: "/project",
  executionStarted: false,
  isPartial: false,
  isError: false,
  durationMs: undefined,
});

const config = readConfig({ levels: { thinking: "inline", audit: "persistent", native: "native" } });
const newStore = (now = () => 100) => createCallStore(name => toolLevel(config, name), now);

test("renderer observations and execution events hydrate only the current instance", () => {
  let now = 100;
  const store = newStore(() => now);
  const other = newStore();
  const ctx = observation("same");
  store.startExecution(ctx.toolCallId);
  assert.equal(store.finishExecution(ctx.toolCallId, true, 0), false);
  assert.equal(store.view.getCall(ctx.toolCallId), undefined);
  store.observeRender("read", ctx);
  store.startExecution(ctx.toolCallId);
  assert.equal(store.view.getCall(ctx.toolCallId)?.status, "pending");
  assert.equal(store.view.getCall(ctx.toolCallId)?.startedAt, 100);
  now = 200;
  const running = { ...ctx, executionStarted: true, isPartial: true };
  const details = { fixture: true };
  const result = { content: [text("one"), { type: "image" }, text("two")], details };
  store.observeRender("read", running, result);
  assert.deepEqual(store.view.getCall(ctx.toolCallId), {
    id: "same",
    name: "read",
    args: ctx.args,
    status: "running",
    cwd: ctx.cwd,
    startedAt: 100,
    output: "one\ntwo",
    details,
  });
  assert.equal(store.finishExecution(ctx.toolCallId, true, 0), true);
  store.observeRender("read", { ...running, isPartial: false, isError: true }, result);
  store.observeRender("read", running);
  assert.equal(store.view.getCall(ctx.toolCallId)?.status, "fail");
  assert.equal(store.view.getCall(ctx.toolCallId)?.durationMs, 0);
  other.observeRender("read", observation("same"));
  assert.equal(other.view.getCall("same")?.status, "pending");
  assert.equal(store.hasActiveCalls(), false);
});

test("branch hydration respects visible breaks, native rows, and standalone persistent calls", () => {
  const { restoreBranch, view } = newStore();
  restoreBranch([
    message(assistant(thought("Plan"), tool("a"), text("   "), tool("b"), text("Visible"), tool("c"))),
    { type: "message", message: { role: "toolResult" } },
    message(assistant(tool("d"), tool("native", "native"), tool("e"), tool("audit", "audit"), tool("f"))),
    { type: "custom_message" },
    message(assistant(tool("g"))),
    { type: "compaction" },
    message(assistant(tool("h"))),
  ]);
  assert.deepEqual(view.getSegment("a"), { ids: ["a", "b"], live: false, tight: false });
  assert.deepEqual(view.getSegment("d"), { ids: ["c", "d"], live: false, tight: false });
  for (const id of ["e", "f", "g", "h"]) assert.deepEqual(view.getSegment(id), { ids: [id], live: false, tight: false });
  assert.equal(view.getSegment("native"), undefined);
  assert.equal(view.getSegment("audit"), undefined);
  assert.equal(view.getThought("a"), "Plan");
  restoreBranch([]);
  assert.equal(view.getThought("a"), undefined);
  assert.equal(view.getSegment("a"), undefined);
});

test("thinking before reply text stays above the reply instead of folding into a later call", () => {
  const { restoreBranch, view } = newStore();
  restoreBranch([message(assistant(thought("Plan"), text("Reply"), tool("a")))]);
  assert.equal(view.getThought("a"), undefined);
  restoreBranch([message(assistant(thought("Plan"), text("  "), tool("b")))]);
  assert.equal(view.getThought("b"), "Plan");
});

test("thinking right after a grouped call folds back into that call", () => {
  const store = newStore();
  const { restoreBranch, view } = store;
  const reply = { ...assistant(thought("Check"), text("Reply")), timestamp: 2 };
  restoreBranch([message(assistant(tool("a"))), { type: "message", message: { role: "toolResult" } }, message(reply)]);
  assert.equal(view.getThoughtAfter("a"), "Check");
  assert.equal(view.getThought("a"), undefined);
  assert.equal(store.foldsBack(reply), true);

  const afterText = { ...assistant(thought("Later"), text("Reply")), timestamp: 3 };
  restoreBranch([message(assistant(tool("a"), text("Said"))), message(afterText)]);
  assert.equal(view.getThoughtAfter("a"), undefined);
  assert.equal(store.foldsBack(afterText), false);

  const afterNative = { ...assistant(thought("Native")), timestamp: 4 };
  restoreBranch([message(assistant(tool("n", "native"))), message(afterNative)]);
  assert.equal(view.getThoughtAfter("n"), undefined);
  assert.equal(store.foldsBack(afterNative), false);

  // Before commit, the store answers from the transcript so far.
  restoreBranch([message(assistant(tool("b")))]);
  const live = { ...assistant(thought("Live"), text("Reply")), timestamp: 5 };
  assert.equal(store.foldsBack(live), true);
  store.finishAssistant(live, false);
  assert.equal(view.getThoughtAfter("b"), "Live");
});

test("stream updates regroup on thinking visibility and boundary changes, not text growth", () => {
  let visible = false;
  const store = createCallStore(
    () => "minimal",
    Date.now,
    () => visible,
  );
  store.restoreBranch([message(assistant(tool("history")))]);
  store.startRun();
  store.startMessage(assistant(thought("Plan"), tool("draft")), true);
  const version = store.version();
  store.updateAssistant(assistant(thought("Plan more"), tool("draft")), true);
  assert.equal(store.version(), version);
  assert.deepEqual(store.view.getSegment("draft")?.ids, ["history", "draft"]);

  visible = true;
  store.updateAssistant(assistant(thought("Plan more"), tool("draft")), true);
  assert.equal(store.version(), version + 1);
  assert.deepEqual(store.view.getSegment("draft")?.ids, ["draft"]);

  store.updateAssistant(assistant(thought("Plan more"), tool("draft"), text("Reply"), tool("check")), true);
  assert.deepEqual(store.view.getSegment("draft")?.ids, ["draft"]);
  assert.deepEqual(store.view.getSegment("check")?.ids, ["check"]);
});

test("stream snapshots replace draft order, and settlement folds live thinking breaks", () => {
  const store = newStore();
  const { view } = store;
  store.restoreBranch([message(assistant(tool("history")))]);
  store.observeRender("read", observation("history"));
  store.startRun();
  store.startMessage({ role: "user" }, true);
  store.startMessage(assistant(tool("draft")), true);
  const final = assistant(tool("finished"), thought("Next checks"), tool("cancelled"));
  store.updateAssistant(final, true);
  store.observeRender("read", observation("finished"), { content: [text("done")], details: undefined });
  store.observeRender("read", { ...observation("cancelled"), executionStarted: true });
  assert.equal(view.getSegment("draft"), undefined);
  assert.deepEqual(view.getSegment("history"), { ids: ["history"], live: false, tight: false });
  assert.deepEqual(view.getSegment("cancelled"), { ids: ["cancelled"], live: true, tight: false });
  assert.deepEqual(
    store.activeMinimalCalls().map(({ id }) => id),
    ["cancelled"],
  );
  store.finishAssistant(final, true);
  assert.deepEqual(view.getSegment("finished"), { ids: ["finished"], live: true, tight: false });
  store.settleRun();
  assert.deepEqual(view.getSegment("finished"), { ids: ["finished", "cancelled"], live: false, tight: false });
  assert.equal(view.getCall("cancelled")?.status, "fail");
  assert.equal(view.getThought("finished"), "Next checks");
});
