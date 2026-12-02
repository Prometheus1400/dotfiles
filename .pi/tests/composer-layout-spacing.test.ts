import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutDock } from "../agent/extensions/composer-layout/dock-spacing.ts";
import { expandFill, HEADER_FILL } from "../agent/extensions/composer-layout/header-fill.ts";
import {
  dockActivity,
  dockFill,
  dockQueue,
  dockTrailing,
  dockTurnSummary,
  type DockWidget,
} from "../agent/extensions/composer-layout/roles.ts";

const fill = { [dockFill]: true } as const;
const activity = { [dockActivity]: true } as const;
const summary = { [dockTurnSummary]: true } as const;
const queue = { [dockQueue]: true } as const;
const spacer: DockWidget = {};

const rows = (
  children: readonly DockWidget[],
  parts: readonly (readonly string[])[],
  working: readonly string[] = [],
  statusGap = false,
  width = 80,
) => layoutDock(children, parts, working, statusGap, width).flatMap(segment => segment.rows);

test("groups go reference, activity, then the turn group, with one gap between groups", () => {
  const children = [spacer, summary, activity, {}, queue, activity];
  const parts = [[""], ["Usage", ""], ["Agents", "╰ demo", ""], ["", "PR #1"], ["↳ 1 queued"], ["Processes", "╰ dev"]];
  assert.deepEqual(rows(children, parts), ["", "PR #1", "", "Agents", "╰ demo", "", "Processes", "╰ dev", "", "Usage", "↳ 1 queued"]);
});

test("the working line takes the summary slot, flush-left, between activity and queued input", () => {
  const children = [spacer, activity, queue];
  const parts = [[""], ["Agents", "╰ demo"], ["↳ 1 queued"]];
  assert.deepEqual(rows(children, parts, ["", " \x1b[36m⠧\x1b[0m 2.0s", ""]), [
    "",
    "Agents",
    "╰ demo",
    "",
    "\x1b[36m⠧\x1b[0m 2.0s",
    "↳ 1 queued",
  ]);
  assert.deepEqual(rows(children, parts, [" ⠧ 2.0s"]).slice(-2), ["⠧ 2.0s", "↳ 1 queued"]);
  assert.deepEqual(rows([spacer], [[""]], [" ⠧ 2.0s"]), ["", "⠧ 2.0s"]);
});

test("one separator on top, reusing a blank row the status area ends with", () => {
  assert.deepEqual(rows([spacer, {}], [[], ["Stock"]]), ["", "Stock"]);
  assert.deepEqual(rows([spacer, {}], [[""], ["Stock"]], [], true), ["Stock"]);
  assert.deepEqual(rows([spacer, {}], [[""], []]), [""]);
  assert.deepEqual(rows([spacer, {}, {}], [[""], ["PR #1", ""], ["", "Stock"]]), ["", "PR #1", "Stock"]);
});

test("a trailing widget shares the summary row, and a non-finite width is rejected", () => {
  const trailing = { [dockTrailing]: true } as const;
  assert.deepEqual(rows([spacer, summary, trailing], [[""], ["Usage"], ["branch"]], [], false, 20), ["", "Usage         branch"]);
  assert.throws(() => layoutDock([spacer, trailing], [[""], ["branch"]], [], false, Infinity), /finite width/);
  assert.throws(() => layoutDock([spacer, trailing], [[""], ["branch"]], [], false, Number.NaN), /finite width/);
});

test("fill and blank-only widgets keep their rows and sit first without gaps", () => {
  const preview = ["", "", "Preview"];
  const hold = ["", ""];
  assert.deepEqual(rows([spacer, {}, fill, summary], [[""], ["Stock"], preview, ["Usage"]]), ["", ...preview, "Stock", "", "Usage"]);
  assert.deepEqual(rows([spacer, {}, {}], [[""], ["Stock"], hold]), ["", ...hold, "Stock"]);
});

test("internal breaks survive trimming, and segments map rows back to their widgets", () => {
  const segments = layoutDock([spacer, {}, activity], [[""], ["Title", "", "Body", ""], ["Agents"]], [], false, 80);
  assert.deepEqual(segments, [
    { source: 0, rows: [""] },
    { source: 1, rows: ["Title", "", "Body"] },
    { source: "gap", rows: [""] },
    { source: 2, rows: ["Agents"] },
  ]);
});

test("the header fill row becomes the screen's spare rows and vanishes once the frame is full", () => {
  assert.deepEqual(expandFill(["header", HEADER_FILL, "editor"], 5), ["header", "", "", "", "editor"]);
  assert.deepEqual(expandFill(["header", HEADER_FILL, "a", "b", "c"], 3), ["header", "a", "b", "c"]);
  const plain = ["a", "b"];
  assert.equal(expandFill(plain, 10), plain);
});
