import assert from "node:assert/strict";
import test from "node:test";
import { clampSelection, moveSelection, windowStart } from "../list.ts";

test("moveSelection clamps or wraps", () => {
  assert.equal(moveSelection(0, -1, 3), 0);
  assert.equal(moveSelection(2, 1, 3), 2);
  assert.equal(moveSelection(0, -1, 3, "wrap"), 2);
  assert.equal(moveSelection(2, 1, 3, "wrap"), 0);
  assert.equal(moveSelection(5, 1, 0), 0);
  assert.equal(clampSelection(9, 3), 2);
});

test("windowStart centers or follows the end", () => {
  assert.equal(windowStart(5, 3, 10), 0);
  assert.equal(windowStart(10, 20, 5), 8);
  assert.equal(windowStart(19, 20, 5), 15);
  assert.equal(windowStart(3, 20, 5, "end"), 0);
  assert.equal(windowStart(7, 20, 5, "end"), 3);
});
