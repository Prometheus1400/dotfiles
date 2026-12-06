import assert from "node:assert/strict";
import { test } from "node:test";
import { promptSpacerRows, widgetEnd, widgetRows, widgetWidth } from "../geometry.ts";

const document = (above: number, below: number) => [
  ...Array<string>(above).fill("transcript"),
  `footer${widgetEnd}`,
  ...Array<string>(below).fill("composer"),
];

test("preview width respects the configured maximum and terminal edges", () => {
  assert.equal(widgetWidth(120, 104), 104);
  assert.equal(widgetWidth(80, 104), 78);
  assert.equal(widgetWidth(2, 104), 1);
});

test("preview fills the viewport without covering the editor dock", () => {
  assert.equal(widgetRows(document(56, 4), 24), 19);
  assert.equal(widgetRows(document(56, 10), 24), 13);
});

test("preview height is independent of transcript length", () => {
  assert.equal(widgetRows(document(2, 4), 24), widgetRows(document(90, 4), 24));
});

test("fullscreen keeps the status and pending rows in the dock", () => {
  assert.equal(widgetRows(document(56, 4), 24, { transcriptRows: 50, previewRows: 3 }), 15);
});

test("no rows are available without a boundary or with a full-height dock", () => {
  assert.equal(widgetRows(["no marker"], 24), 0);
  assert.equal(widgetRows(document(5, 30), 24), 0);
});

test("the close spacer keeps the same document height and yields rows as chat grows", () => {
  assert.equal(promptSpacerRows(100, 100, 39, 46), 39);
  assert.equal(promptSpacerRows(100, 107, 39, 46), 32);
  assert.equal(promptSpacerRows(100, 140, 39, 46), 0);
  assert.equal(promptSpacerRows(100, 100, 39, 20), 19);
});
