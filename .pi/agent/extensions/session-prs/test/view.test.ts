import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize } from "../events.ts";
import { decodeGhMetadata } from "../github.ts";
import { renderPrRow, type Metadata } from "../view.ts";

const url = "https://github.com/acme/widgets/pull/7";
const approved = (mergeStateStatus: string, conclusion = "SUCCESS"): Metadata => ({
  title: "Fix",
  state: "OPEN",
  isDraft: false,
  statusCheckRollup: [{ conclusion }],
  reviewDecision: "APPROVED",
  mergeStateStatus,
});

test("an approval that still cannot merge reads as blocked once CI passed", () => {
  assert.match(renderPrRow(url, approved("BLOCKED")), /approved, merge blocked/);
  assert.match(summarize(url, approved("BLOCKED")), /review: approved, merge blocked/);
  assert.match(renderPrRow(url, approved("CLEAN")), /· approved ·/);
  // Failing or pending checks already explain the block.
  assert.doesNotMatch(renderPrRow(url, approved("BLOCKED", "FAILURE")), /merge blocked/);
  assert.doesNotMatch(renderPrRow(url, approved("BLOCKED", "IN_PROGRESS")), /merge blocked/);
});

test("merge state decodes when known and is dropped otherwise", () => {
  const raw = { url, title: "Fix", state: "OPEN", isDraft: false, statusCheckRollup: [], reviewDecision: "APPROVED" };
  assert.equal(decodeGhMetadata({ ...raw, mergeStateStatus: "BLOCKED" }, url)?.mergeStateStatus, "BLOCKED");
  assert.equal(decodeGhMetadata({ ...raw, mergeStateStatus: "SIDEWAYS" }, url)?.mergeStateStatus, undefined);
  assert.ok(decodeGhMetadata(raw, url));
});
