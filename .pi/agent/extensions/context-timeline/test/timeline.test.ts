import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeSection } from "../../lib/settings.ts";
import {
  activityIds,
  activityRefs,
  projectTimeline,
  settings,
  timelineCells,
  tokenCells,
  tokenHits,
  tokenLayout,
  usedCells,
} from "../index.ts";

test("defaults to token weighting and accepts message weighting", () => {
  assert.equal(decodeSection(settings, {}).value.weighting, "tokens");
  assert.equal(decodeSection(settings, { contextTimeline: { weighting: "messages" } }).value.weighting, "messages");
});

test("fills against model capacity rather than the length of session history", () => {
  assert.equal(usedCells(32, 58_300, 272_000), 7);
  assert.equal(usedCells(32, 0, 272_000), 0);
  assert.equal(usedCells(32, null, 272_000), 0);
  assert.equal(usedCells(32, 300_000, 272_000), 32);
  assert.equal(usedCells(4, 1, 272_000), 1);
});

const block = (active: boolean, tier: number, ...effectiveMessageIds: string[]) => ({ active, tier, effectiveMessageIds });

test("projects active folds onto the current branch, favoring the highest tier on overlap", () => {
  const sidecar = {
    schemaVersion: 1,
    blocks: [
      block(true, 3, "e"),
      block(true, 1, "c#tool-call", "e"),
      block(false, 3, "a"),
      block(true, 2, "off-branch"),
      block(true, 2, "d"),
    ],
  };
  assert.deepEqual(projectTimeline(sidecar, ["a", "b", "c", "d", "e", "f"]), {
    ids: ["a", "b", "c", "d", "e", "f"],
    tiers: [0, 0, 1, 2, 3, 0],
    folds: 3,
    blocks: new Map(),
    covered: new Map([
      ["c", { tier: 1, summary: "" }],
      ["d", { tier: 2, summary: "" }],
      ["e", { tier: 3, summary: "" }],
    ]),
  });
});

test("reads legacy sidecars but ignores unsupported versions and malformed state", () => {
  assert.deepEqual(projectTimeline({ blocks: [null, block(true, 4, "a"), block(true, 1, "a")] }, ["a"]), {
    ids: ["a"],
    tiers: [1],
    folds: 1,
    blocks: new Map(),
    covered: new Map([["a", { tier: 1, summary: "" }]]),
  });
  assert.equal(projectTimeline({ schemaVersion: 2, blocks: [] }, ["a"]), undefined);
  assert.equal(projectTimeline(null, ["a"]), undefined);
});

test("search highlights matched messages and the branch members of matched blocks", () => {
  const timeline = projectTimeline({ blocks: [{ ...block(false, 1, "b#tool-call", "c", "off-branch"), blockId: "b1" }] }, [
    "a",
    "b",
    "c",
    "d",
  ]);
  assert.ok(timeline);
  const refs = activityRefs(
    "search_context",
    `Found 2 match(es) for "topic" (searched 1 blocks + 3 messages):

message a#call (assistant) T1 score:1.00 113tok  "Hit"
  → decompress({ blockId: "b2" })  (block containing message a#call)

block b1 T1 score:0.97 18.7K  "Summary"
  → decompress({ blockId: "b1" })`,
  );
  assert.deepEqual(activityIds(timeline, refs), new Set(["a", "b", "c"]));
  assert.deepEqual(activityRefs("search_context", 'No matches for "topic" across 1 block(s).'), []);
});

test("recall highlights only the opened message or block, not errors or previews", () => {
  assert.deepEqual(activityRefs("decompress", "Message abc#call (tool, block b2, 45 chars) restored inline:\n\ntext"), [
    { kind: "message", ref: "abc#call" },
  ]);
  assert.deepEqual(activityRefs("decompress", "Message abc (user, block b2, 45 chars) written to /tmp/msg."), [
    { kind: "message", ref: "abc" },
  ]);
  assert.deepEqual(activityRefs("decompress", "Block b2 (2 items, 45 chars) written to /tmp/block."), [{ kind: "block", ref: "b2" }]);
  assert.deepEqual(activityRefs("decompress", "Restored block b2 (1 item) inline:\n\ntext"), [{ kind: "block", ref: "b2" }]);
  assert.deepEqual(activityRefs("decompress", "Block b2 not found. Active blocks: b1."), []);
});

test("allocates one span per summary and maps hidden messages to it without estimating them", () => {
  const timeline = projectTimeline({ blocks: [{ ...block(true, 2, "b", "c"), summary: "x".repeat(40) }] }, ["a", "b", "c", "d"]);
  assert.ok(timeline);
  const layout = tokenLayout(timeline, id => {
    assert.ok(id === "a" || id === "d");
    return id === "a" ? 80 : 10;
  });
  assert.equal(layout.total, 100);
  assert.deepEqual(tokenCells(layout, 10), [0, 0, 0, 0, 0, 0, 0, 0, 2, 0]);
  assert.deepEqual(
    tokenHits(layout, 10, new Set(["c"])),
    Array.from({ length: 10 }, (_, i) => i === 8),
  );
  assert.deepEqual(tokenHits(layout, 2, new Set(["c"])), [false, true]);
});

test("fills proportionally on wide rows and keeps the highest tier in each narrow cell", () => {
  assert.deepEqual(timelineCells([1, 0, 3], 6), [1, 1, 0, 0, 3, 3]);
  assert.deepEqual(timelineCells([3, 1, 0, 0, 2, 1], 2), [3, 2]);
});
