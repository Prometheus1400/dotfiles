import assert from "node:assert/strict";
import test from "node:test";
import { decodeConfig, readConfig, toolLevel } from "../config.ts";

test("missing settings take the built-in levels and preview rows", () => {
  const config = readConfig(undefined);
  assert.equal(config.collapsedView, "compact");
  assert.equal(config.lead, "icon");
  assert.equal(config.skillReads, false);
  assert.equal(config.inlineKeep, 5);
  assert.equal(config.redrawOnSettle, false);
  assert.equal(config.diffLines, 20);
  assert.equal(config.writeLines, 8);
  assert.deepEqual(config.previewRows, { output: 12, read: 3, highlights: 6, short: 5, thinking: 4, command: 2, body: 12 });
  assert.equal(toolLevel(config, "edit"), "inline");
  assert.equal(toolLevel(config, "thinking"), "inline-until-done");
  assert.equal(toolLevel(config, "bash"), "minimal");
  assert.equal(toolLevel(config, "toString"), "minimal");
  assert.equal(toolLevel(config, "constructor"), "minimal");
});

test("valid overrides replace defaults and unlisted tools stay minimal", () => {
  const config = readConfig({
    collapsedView: "auto",
    lead: "bar",
    skillReads: true,
    inlineKeep: 1,
    diffLines: 8,
    writeLines: 4,
    previewRows: { output: 1, read: 0, highlights: 2, short: 3, thinking: 4, command: 5, body: 6 },
    levels: { edit: "persistent", todo: "hidden" },
    highlights: { subagent: false, web_search: true },
  });
  assert.equal(config.collapsedView, "auto");
  assert.equal(config.lead, "bar");
  assert.equal(config.skillReads, true);
  assert.equal(config.inlineKeep, 1);
  assert.equal(config.diffLines, 8);
  assert.equal(config.writeLines, 4);
  assert.deepEqual(config.previewRows, { output: 1, read: 0, highlights: 2, short: 3, thinking: 4, command: 5, body: 6 });
  assert.equal(toolLevel(config, "edit"), "persistent");
  assert.equal(toolLevel(config, "todo"), "hidden");
  assert.equal(toolLevel(config, "write"), "inline");
  assert.equal(config.highlights.get("subagent"), false);
  assert.equal(config.highlights.get("web_search"), true);
});

test("arrays, fractions, and inherited tool names fall back instead of being read", () => {
  const inherited = Object.create({ toString: "native", constructor: "hidden" }) as Record<string, unknown>;
  inherited.edit = "persistent";
  inherited.todo = "sideways";
  const { value, problems } = decodeConfig({
    collapsedView: "wide",
    inlineKeep: 1.5,
    diffLines: 0,
    previewRows: [],
    levels: inherited,
    highlights: ["nope"],
  });
  assert.equal(value.collapsedView, "compact");
  assert.equal(value.inlineKeep, 5);
  assert.equal(value.diffLines, 20);
  assert.equal(value.previewRows.output, 12);
  assert.equal(toolLevel(value, "edit"), "persistent");
  assert.equal(toolLevel(value, "write"), "inline");
  assert.equal(toolLevel(value, "todo"), "minimal");
  assert.equal(toolLevel(value, "toString"), "minimal");
  assert.equal(toolLevel(value, "constructor"), "minimal");
  assert.equal(value.highlights.size, 0);
  assert.ok(problems.some(problem => problem.startsWith("quietTranscript.previewRows")));
  assert.ok(problems.some(problem => problem.startsWith("quietTranscript.levels.todo")));
  assert.ok(problems.some(problem => problem.startsWith("quietTranscript.highlights")));
  assert.equal(
    problems.some(problem => problem.includes("toString") || problem.includes("constructor")),
    false,
  );
});
