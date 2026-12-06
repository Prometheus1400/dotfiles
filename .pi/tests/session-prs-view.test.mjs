import assert from "node:assert/strict";
import { test } from "node:test";
import { getOsc8LinkAtColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { renderPrRow } from "../agent/extensions/session-prs/view.ts";

const url = "https://github.com/acme/repo/pull/42";
const title = "Fix 表示 👩‍💻 in the preview";
const failed = { title, state: "OPEN", isDraft: true, statusCheckRollup: [{ conclusion: "FAILURE" }] };

test("PR rows use semantic theme roles and label state without relying on color", () => {
  const styled = [];
  const row = renderPrRow(url, failed, 90, {
    fg: (color, text) => {
      styled.push([color, text]);
      return text;
    },
  });
  assert.equal(stripTerminalSequences(row), `PR · acme/repo#42 ↗ · draft · CI failed · ${title}`);
  assert.ok(styled.some(([color, text]) => color === "accent" && text === "acme/repo#42 ↗"));
  assert.ok(styled.some(([color, text]) => color === "error" && text === "CI failed"));
  assert.equal(
    stripTerminalSequences(renderPrRow(url, { state: "OPEN", statusCheckRollup: [{ state: "PENDING" }] })),
    "PR · acme/repo#42 ↗ · open · CI pending",
  );
  assert.equal(stripTerminalSequences(renderPrRow(url, { state: "MERGED", isDraft: true })), "PR · acme/repo#42 ↗ · merged");
});

test("PR rows show GitHub review decisions as compact status fields", () => {
  const render = reviewDecision => stripTerminalSequences(renderPrRow(url, { state: "OPEN", reviewDecision, title }));
  assert.equal(render("APPROVED"), `PR · acme/repo#42 ↗ · open · approved · ${title}`);
  assert.equal(render("REVIEW_REQUIRED"), `PR · acme/repo#42 ↗ · open · review required · ${title}`);
  assert.equal(render("CHANGES_REQUESTED"), `PR · acme/repo#42 ↗ · open · changes requested · ${title}`);
  for (const noDecision of [null, "", "UNKNOWN"]) {
    assert.equal(render(noDecision), `PR · acme/repo#42 ↗ · open · ${title}`);
  }
});

test("requested changes stay visible on a narrow row when checks are not failing", () => {
  const row = renderPrRow(url, { ...failed, statusCheckRollup: [{ state: "PENDING" }], reviewDecision: "CHANGES_REQUESTED" }, 40);
  assert.equal(stripTerminalSequences(row), "PR · acme/repo#42 ↗ · changes requested");
  assert.equal(getOsc8LinkAtColumn(row, 5), url);
});

test("narrow PR rows drop secondary details before losing the clickable identity", () => {
  const at = width => stripTerminalSequences(renderPrRow(url, failed, width));
  assert.equal(at(34), "PR · acme/repo#42 ↗ · CI failed");
  assert.equal(at(16), "PR · repo#42 ↗");
  assert.equal(at(11), "PR · #42 ↗");
  assert.equal(at(6), "#42");
  assert.equal(at(0), "");
  for (let width = 1; width <= 80; width++) {
    const row = renderPrRow(url, failed, width);
    assert.ok(visibleWidth(row) <= width, `row fits ${width} columns`);
    const labelStart = stripTerminalSequences(row).startsWith("PR · ") ? 5 : 0;
    assert.equal(getOsc8LinkAtColumn(row, labelStart), url, `link works at ${width} columns`);
  }
  assert.match(at(51), /…$/);
});

test("PR titles stay on one line and cannot carry terminal controls", () => {
  const row = stripTerminalSequences(renderPrRow(url, { title: "  Fix\npreview\u202E\x1b[31m title  " }));
  assert.equal(row, "PR · acme/repo#42 ↗ · Fix preview title");
});
