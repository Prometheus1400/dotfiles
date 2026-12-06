import assert from "node:assert/strict";
import { test } from "node:test";
import type { Component } from "@earendil-works/pi-tui";
import { mergeThinkingLabels } from "../thinking-mount.ts";

const component = (): Component => ({ render: () => [], invalidate() {} });
const label = ["", "\x1b[3m ▸ thinking\x1b[23m"];

test("a run of folded thinking labels keeps the first and drops the blank rows between them", () => {
  const [a, b, gap, c, tool, d] = [component(), component(), component(), component(), component(), component()];
  const folded = new Set([a, b, c, d]);
  const rendered = mergeThinkingLabels(
    [
      { component: a, lines: label },
      { component: b, lines: label },
      { component: gap, lines: [""] },
      { component: c, lines: label },
      { component: tool, lines: ["", " ▸ bash 2"] },
      { component: d, lines: label },
    ],
    item => folded.has(item),
  );
  assert.deepEqual(
    rendered.map(({ component, lines }) => [component, lines.length]),
    [
      [a, 2],
      [b, 0],
      [gap, 0],
      [c, 0],
      [tool, 2],
      [d, 2],
    ],
  );
});

test("labels from other components, expanded thinking, and trailing blank rows stay put", () => {
  const [a, other, b, tail] = [component(), component(), component(), component()];
  const rendered = mergeThinkingLabels(
    [
      { component: a, lines: label },
      { component: other, lines: label },
      { component: b, lines: ["", " ▸ thinking", " more"] },
      { component: tail, lines: [""] },
    ],
    item => item === a || item === b,
  );
  assert.deepEqual(
    rendered.map(({ lines }) => lines.length),
    [2, 2, 3, 1],
  );
});

test("a message with several folded thinking runs shows one label", () => {
  const a = component();
  const rendered = mergeThinkingLabels([{ component: a, lines: [...label, ...label, ...label] }], item => item === a);
  assert.deepEqual(rendered[0]?.lines, label);
});
