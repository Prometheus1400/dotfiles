import assert from "node:assert/strict";
import { test } from "node:test";
import { addUsage, startTurn, summaryVariants } from "../usage.ts";

test("cached reads and writes count as input; the summary shortens to fit", () => {
  let turn = startTurn(1000);
  turn = addUsage(turn, { input: 2000, output: 500, cacheRead: 8000, cacheWrite: 0 });
  turn = addUsage(turn, { input: 1000, output: 700, cacheRead: 0, cacheWrite: 1000 });
  assert.deepEqual(summaryVariants(turn, 5200), [
    "12K in · 1.2K out · cache 67% · 4s",
    "12K in · 1.2K out · cache 67%",
    "12K in · 1.2K out",
  ]);
  assert.deepEqual(summaryVariants(startTurn(0), 10), []);
});

test("the run time uses the working row's notation", () => {
  const turn = addUsage(startTurn(0), { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 });
  assert.equal(summaryVariants(turn, 125_600)[0], "10 in · 10 out · cache 0% · 2m 5s");
});
