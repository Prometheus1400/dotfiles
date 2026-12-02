import assert from "node:assert/strict";
import { test } from "node:test";
import { gitVariants } from "../git.ts";
import { addUsage, startTurn, summaryVariants } from "../usage.ts";

test("cached reads and writes count as input; the summary shortens to fit", () => {
  let turn = startTurn(1000);
  turn = addUsage(turn, { input: 2000, output: 500, cacheRead: 8000, cacheWrite: 0 });
  turn = addUsage(turn, { input: 1000, output: 700, cacheRead: 0, cacheWrite: 1000 });
  assert.deepEqual(summaryVariants(turn, 5200), [
    "12K in · 1.2K out · cache 67% · 4.2s",
    "12K in · 1.2K out · cache 67%",
    "12K in · 1.2K out",
  ]);
  assert.deepEqual(summaryVariants(startTurn(0), 10), []);
});

test("a clean tree reads clean; changes drop the stack position first", () => {
  const clean = { branch: "main", ahead: 0, behind: 0, changed: 0, untracked: 0, conflicts: 0, added: 0, removed: 0, detached: false };
  const text = (git: Parameters<typeof gitVariants>[0]) =>
    gitVariants(git).map(groups => groups.map(group => group.map(part => part.text).join(" ")).join(" · "));
  assert.deepEqual(text(clean)[0], "clean");
  const busy = { ...clean, ahead: 2, changed: 3, added: 10, removed: 4, stack: { at: 2, of: 3, restack: false } };
  assert.deepEqual(text(busy), ["stack 2/3 · ↑2 · ✎3 +10 −4", "↑2 · ✎3 +10 −4", "↑2 · ✎3", "✎3"]);
});
