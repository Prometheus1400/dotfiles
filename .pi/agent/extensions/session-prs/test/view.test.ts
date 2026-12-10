import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { prRow, summarize } from "../events.ts";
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
  assert.deepEqual(prRow(url, approved("BLOCKED")).ci, "passed");
  assert.equal(prRow(url, approved("BLOCKED")).review, "approved");
  assert.deepEqual(prRow(url), { url, label: prRow(url).label, summary: summarize(url) });
  assert.match(renderPrRow(url, approved("CLEAN")), /· approved ·/);
  // Failing or pending checks already explain the block.
  assert.doesNotMatch(renderPrRow(url, approved("BLOCKED", "FAILURE")), /merge blocked/);
  assert.doesNotMatch(renderPrRow(url, approved("BLOCKED", "IN_PROGRESS")), /merge blocked/);
});

test("the widget shows the base branch and truncates it before hiding status", () => {
  const status = { state: "OPEN", statusCheckRollup: [{ conclusion: "FAILURE" }] };
  const metadata = { ...status, baseRefName: "feature/Parent", title: "A title" };
  assert.match(renderPrRow(url, metadata), /→ feature\/Parent · open · CI failed · A title$/u);
  const width = visibleWidth(renderPrRow(url, status)) + visibleWidth(" · → feat…");
  const row = renderPrRow(url, metadata, width);
  assert.match(stripVTControlCharacters(row), /→ feat… · open · CI failed$/u);
  assert.equal(visibleWidth(row), width);
  assert.doesNotMatch(renderPrRow(url, status), /→/u);
});

const raw = { url, title: "Fix", state: "OPEN", isDraft: false, statusCheckRollup: [], reviewDecision: "APPROVED" };

test("base branch decodes when present without requiring it for status", () => {
  assert.equal(decodeGhMetadata({ ...raw, baseRefName: "feature/parent" }, url)?.baseRefName, "feature/parent");
  assert.deepEqual(decodeGhMetadata({ ...raw, baseRefName: 42 }, url), decodeGhMetadata(raw, url));
  assert.deepEqual(decodeGhMetadata({ ...raw, baseRefName: "" }, url), decodeGhMetadata(raw, url));
});

test("merge state decodes when known and is dropped otherwise", () => {
  assert.equal(decodeGhMetadata({ ...raw, mergeStateStatus: "BLOCKED" }, url)?.mergeStateStatus, "BLOCKED");
  assert.equal(decodeGhMetadata({ ...raw, mergeStateStatus: "SIDEWAYS" }, url)?.mergeStateStatus, undefined);
  assert.ok(decodeGhMetadata(raw, url));
});
