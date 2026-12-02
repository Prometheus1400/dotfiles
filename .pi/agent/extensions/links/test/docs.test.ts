import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTitle } from "../docs.ts";
import { findChips, renderChips } from "../chips.ts";

const id = "1GdNnBueWDH3MiCxnL0ygsXN-yq67ZquY9zHq1Dgn8rs";
const url = `https://docs.google.com/document/d/${id}/edit?usp=drivesdk#heading=h.example`;
const sheet = "https://docs.google.com/spreadsheets/d/abc_1-2/edit#gid=0";
const deck = "https://docs.google.com/presentation/d/deck/edit";

test("finds Docs, Sheets and Slides IDs once each and ignores other URLs", () => {
  const text = `see ${url} and ${url}, ${sheet} (${deck}) (https://example.com/document/d/x)`;
  assert.deepEqual(
    findChips(text).map(({ key }) => key),
    [id, "abc_1-2", "deck"],
  );
});

test("strips the untrusted-data wrapper from file names", () => {
  assert.equal(
    cleanTitle("«untrusted-data» Design: Model Spec v2 «/untrusted-data» (untrusted third-party content — x)"),
    "Design: Model Spec v2",
  );
  assert.equal(cleanTitle("Plain  name"), "Plain name");
});

test("keeps uncached Docs links verbatim and escapes Markdown in cached titles", () => {
  assert.equal(
    renderChips(`${url}, ${deck}`, ({ key }) => (key === id ? "Spec [v2] *draft*" : undefined)),
    `[\u{f0219} Doc · Spec \\[v2\\] \\*draft\\*](${url}), ${deck}`,
  );
});

test("uses a distinct icon for each file type", () => {
  assert.equal(
    renderChips(`${url} ${sheet} ${deck}`, () => "Example"),
    `[\u{f0219} Doc · Example](${url}) [\u{f021b} Sheet · Example](${sheet}) [\u{f0227} Slides · Example](${deck})`,
  );
});
