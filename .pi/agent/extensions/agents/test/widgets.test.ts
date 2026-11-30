import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { orderDockWidgets } from "../../composer-layout/dock-spacing.ts";
import { dockActivity, dockFill } from "../../composer-layout/roles.ts";
import type { DockProvider, DockRow } from "../../work-dock/api.ts";
import { createDockStore } from "../../work-dock/index.ts";
import { renderActivity } from "../activity-widget.ts";
import type { LiveRun, RunInfo } from "../registry.ts";

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;
const info: RunInfo = { id: "run", label: "Fix flaky test", agent: "delegate", depth: 1, task: "Fix test", cwd: "/", background: true };
const working: LiveRun<null> = {
  ...info, startedAt: 0, stateSince: 0, state: "running", session: null, attempt: { controller: new AbortController() },
  activity: { model: "Sonnet", effort: "high", status: "running tests", output: ["oldest", "older", "newest"] },
};
const waiting: LiveRun<null> = {
  ...working, id: "wait", agent: "reviewer", label: "Audit migrations", state: "waiting",
  activity: { ...working.activity, model: "Haiku", effort: undefined }, question: { id: "q", text: "Which test?", finish() {} },
};

test("activity gives newest output and agent status priority within pane height", () => {
  const stacked = { outputLayout: "stacked", stackedPreviewLines: 2 } as const;
  const rows = renderActivity([working, waiting], stacked, 88, 6, 0, theme);
  assert.deepEqual(rows, [
    "Agents", "│ ⠋ Sonnet/high · Fix flaky test · running tests",
    "│ │ older", "│ ╰ newest", "╰ ? reviewer · Haiku · Audit migrations · waiting on supervisor",
  ]);
  const medium = renderActivity([working], stacked, 45, 2, 0, theme);
  assert.equal(medium[1], "╰ ⠋ Sonnet · Fix flaky test · running tests");
  const short = renderActivity([working, waiting], stacked, 38, 4, 1, theme);
  assert.equal(short[1], "│ ⠙ Fix flaky test · running tests");
  assert.equal(short[2], "│ ╰ newest");
  assert.equal(short[3], "╰ ? Audit migrations · needs reply");
  assert.ok(short.every((row) => visibleWidth(row) <= 38));
  assert.deepEqual(renderActivity([], stacked, 88, 6, 0, theme), []);
  const inline = renderActivity([working, waiting], { ...stacked, outputLayout: "inline" }, 88, 6, 0, theme);
  assert.equal(inline.length, 3);
  assert.match(inline[1], /Sonnet\/high · Fix flaky test · running tests · newest$/);
  assert.deepEqual(renderActivity([working, waiting], { ...stacked, outputLayout: "off" }, 88, 6, 0, theme), [
    "Agents", "│ ⠋ Sonnet/high · Fix flaky test · running tests",
    "╰ ? reviewer · Haiku · Audit migrations · waiting on supervisor",
  ]);
});

test("activity shows output tokens before the status, shedding them after the model", () => {
  const counting: LiveRun<null> = { ...working, activity: { ...working.activity, outputTokens: { count: 1234, estimated: false } } };
  const settings = { outputLayout: "off", stackedPreviewLines: 2 } as const;
  assert.equal(renderActivity([counting], settings, 88, 4, 0, theme)[1], "╰ ⠋ Sonnet/high · Fix flaky test · 1.2k tok · running tests");
  assert.equal(renderActivity([counting], settings, 45, 4, 0, theme)[1], "╰ ⠋ Fix flaky test · 1.2k tok · running tests");
  assert.equal(renderActivity([counting], settings, 38, 4, 0, theme)[1], "╰ ⠋ Fix flaky test · running tests");
  const estimated: LiveRun<null> = { ...working, activity: { ...working.activity, outputTokens: { count: 40, estimated: true } } };
  assert.match(renderActivity([estimated], settings, 88, 4, 0, theme)[1], /Fix flaky test · ~40 tok · running tests$/);
});

test("activity is nearest the composer without reordering sibling widgets", () => {
  assert.deepEqual(orderDockWidgets([{}, { [dockActivity]: true }, {}, { [dockFill]: true }, {}]), [0, 3, 2, 4, 1]);
  assert.equal(orderDockWidgets([{}, { [dockFill]: true }, {}, { [dockActivity]: true }]), undefined);
});

const provider = (id: string, rows: readonly DockRow[]) => {
  const listeners = new Set<() => void>();
  const api: DockProvider = {
    id, singular: id, plural: id + "s", snapshot: () => rows,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return { api, listeners, update(next: typeof rows) { rows = next; for (const listener of listeners) listener(); } };
};

test("dock collects late providers, updates cached snapshots and isolates provider failures", () => {
  const errors: unknown[] = [];
  const store = createDockStore(() => {}, (error) => errors.push(error));
  const parent = { id: "one", label: "Run tests", status: "running" };
  const child = { id: "two", parentId: "one", label: "Audit tests", status: "waiting" };
  const agents = provider("agent", [parent, child]);
  const processes = provider("process", [{ ...child, label: "Dev server" }]);
  const thirdParty = { ...processes.api, id: "third-party", snapshot() { throw new Error("Unavailable"); } };
  store.collect([]);
  assert.equal(store.rows().length, 0);
  store.collect([agents.api]);
  assert.deepEqual(store.rows().map((entry) => entry.depth), [0, 1]);
  store.collect([agents.api, processes.api, thirdParty]);
  assert.deepEqual(store.rows().map((entry) => entry.depth), [0, 1, 0]);
  assert.equal(new Set(store.rows().map((entry) => entry.key)).size, 3);
  assert.equal(errors.length, 1);
  agents.update([parent]);
  assert.equal(store.rows().length, 2);
  store.collect([processes.api]);
  assert.equal(agents.listeners.size, 0);
  assert.equal(store.rows()[0]?.row.label, "Dev server");
  store.collect([]);
  assert.equal(processes.listeners.size, 0);
});
