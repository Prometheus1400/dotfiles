import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { renderProcessActivity, type ActivityProcess } from "../process-activity.ts";

const theme = { fg: (_tone: string, text: string) => text } as Theme;
const now = 1_000_000;
const lines: Record<string, string> = { dev: "Listening on http://localhost:3000", build: "error: cannot find module 'x'" };
const draw = (processes: readonly ActivityProcess[], width = 80, at = now) =>
  renderProcessActivity(processes, id => lines[id], width, at, theme);

test("running processes show elapsed time and their latest output line", () => {
  assert.deepEqual(draw([{ id: "dev", name: "dev-server", status: "running", startTime: now - 134_000 }]), [
    "Processes",
    "╰ ● dev-server · 2m 14s · Listening on http://localhost:3000",
  ]);
});

test("only live processes show; finished, failed, and stopped ones leave at once", () => {
  const processes: ActivityProcess[] = [
    { id: "build", name: "build", status: "exited", startTime: now - 9_000 },
    { id: "dev", name: "dev-server", status: "running", startTime: now - 5_000 },
    { id: "lint", name: "lint", status: "exited", startTime: now - 3_000 },
    { id: "watch", name: "watcher", status: "killed", startTime: now - 3_000 },
    { id: "slow", name: "slow-stop", status: "terminating", startTime: now - 2_000 },
  ];
  assert.deepEqual(draw(processes), [
    "Processes",
    "│ ● dev-server · 5s · Listening on http://localhost:3000",
    "╰ ◌ slow-stop · stopping · 2s",
  ]);
  assert.deepEqual(draw(processes.filter(({ status }) => status === "exited")), []);
});

test("overflow collapses and narrow widths shed output before the name", () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `job-${i}`, status: "running", startTime: now - i * 1000 }));
  const rows = draw(many);
  assert.equal(rows.length, 5);
  assert.equal(rows.at(-1), "╰ +2 more");
  const narrow = draw([{ id: "dev", name: "dev-server", status: "running", startTime: now - 1000 }], 24);
  assert.deepEqual(narrow, ["Processes", "╰ ● dev-server · 1s"]);
  for (const row of draw([{ id: "dev", name: "a-really-long-process-name", status: "terminating", startTime: now }], 20)) {
    assert.ok(visibleWidth(row) <= 20, row);
  }
});

test("the rail stays within the given height", () => {
  const many = ["a", "b", "c", "d"].map(id => ({ id, name: id, status: "running", startTime: now - 1000 }) as ActivityProcess);
  const rail = (height: number) => renderProcessActivity(many, () => undefined, 80, now, theme, 4, height);
  assert.equal(rail(3).length, 3);
  assert.equal(rail(4).length, 4);
  assert.equal(rail(6).length, 5);
  assert.equal(rail(Number.POSITIVE_INFINITY).length, 5);
  assert.deepEqual(rail(0), []);
});
