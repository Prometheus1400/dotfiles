import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { fakePi } from "../../../../tests/fake-pi.ts";
import { collectToolPresentations } from "../../quiet-transcript/api.ts";
import { readConfig, toolLevel } from "../../quiet-transcript/config.ts";
import { createToolRows } from "../../quiet-transcript/tool-rows.ts";
import { registerPlanMode } from "../index.ts";
import { RECEIPT } from "../state.ts";
import { PLAN_DOCUMENT, pinRow } from "../view.ts";

const plainTheme = { fg: (_color: string, text: string) => text, bg: (_color: string, text: string) => text };
const theme = { ...plainTheme, bold: (text: string) => text } as Theme;

test("the plan pin fits narrow terminals and keeps revision status ahead of the title", () => {
  const pin = {
    title: "計画を確認する before development",
    path: "/tmp/plan folder/r1.md",
    status: "r1 approved",
    color: "success",
    extra: "revising · read-only",
  } as const;
  for (const width of [1, 18, 24, 60, 120]) assert.ok(visibleWidth(pinRow(pin, width)) <= width);
  assert.match(pinRow(pin, 24), /r1 approved/);
  assert.match(pinRow(pin, 120), /file:\/\/\/tmp\/plan%20folder\/r1\.md/);
  assert.doesNotMatch(pinRow(pin, Infinity, undefined, false), /\x1b|file:\/\//);
});

test("the approval and reply hint fits ahead of a long title", () => {
  const row = pinRow(
    {
      title: "A very long plan title ".repeat(10),
      status: "r1 awaiting approval",
      color: "accent",
      extra: "/plan approve · reply to revise",
    },
    70,
  );
  assert.ok(visibleWidth(row) <= 70);
  assert.match(row, /r1 awaiting approval.*\/plan approve.*reply to revise/);
});

test("a submitted plan shows the full Markdown in both transcript views", () => {
  initTheme("dark", false);
  const pi = fakePi();
  registerPlanMode(pi, "/agent");
  const render = pi.entryRenderers.get(PLAN_DOCUMENT);
  assert.ok(render);
  const content = Array.from({ length: 40 }, (_, n) => `Line ${n + 1} — 計画`).join("\n\n");
  const entry = { type: "custom", customType: PLAN_DOCUMENT, id: "e1", parentId: null, timestamp: "" } as const;
  const data = { title: "Plan r2 · awaiting approval", content, note: "Adjusted scope" } as const;
  const draw = (expanded: boolean, width: number) =>
    render({ ...entry, data }, { expanded, keyText: () => "", keyHint: () => "" }, theme)?.render(width) ?? [];
  const collapsed = draw(false, 80).map(stripTerminalSequences).join("\n");
  assert.match(collapsed, /Plan r2 · awaiting approval.*Adjusted scope.*Line 1 —.*Line 40 —/s);
  assert.doesNotMatch(collapsed, /\/plan approve|\/plan <feedback>/);
  assert.deepEqual(draw(true, 80), draw(false, 80));
  assert.ok(draw(false, 29).every(line => visibleWidth(line) <= 29));

  const warning =
    render(
      { ...entry, data: { title: data.title, warning: "r2 is changed on disk." } },
      { expanded: false, keyText: () => "", keyHint: () => "" },
      theme,
    )
      ?.render(80)
      .map(stripTerminalSequences)
      .join("\n") ?? "";
  assert.match(warning, /r2 is changed on disk/);
  assert.doesNotMatch(warning, /\/plan approve/);
});

test("settled plan calls fold in Collapsed and get a per-call header in Expanded", () => {
  const pi = fakePi();
  registerPlanMode(pi, "/agent");
  const settings = JSON.parse(readFileSync(new URL("../../../settings.json", import.meta.url), "utf8"));
  const config = readConfig(settings.quietTranscript);
  const rows = createToolRows({
    config,
    presentations: collectToolPresentations(pi.events),
    levelOf: name => toolLevel(config, name),
    inlineThinking: () => false,
  });
  const id = "plan-submit";
  rows.restore([{ role: "assistant", content: [{ type: "toolCall", id, name: "plan" }] }]);
  rows.calls.observeRender(
    "plan",
    {
      toolCallId: id,
      args: { action: "submit" },
      cwd: "/project",
      executionStarted: true,
      isPartial: false,
      isError: false,
      durationMs: 1,
    },
    { content: [{ type: "text", text: "Submitted revision r1" }], details: undefined },
  );
  const draw = { th: theme, pad: " ", keyText: () => "", width: 100 };
  const collapsed = rows.renderer.drawCall(id, draw, "collapsed");
  assert.equal(collapsed.length, 1);
  assert.match(collapsed[0] ?? "", /▸.*plan/);
  assert.doesNotMatch(collapsed.join("\n"), /Submitted revision r1/);
  const expanded = rows.renderer.drawCall(id, draw, "expanded").join("\n");
  assert.match(expanded, /plan +submit/);
  assert.doesNotMatch(expanded, /Submitted revision r1/);
});

test("a plan receipt uses the quiet notice in both transcript views", () => {
  const pi = fakePi();
  registerPlanMode(pi, "/agent");
  const render = pi.entryRenderers.get(RECEIPT);
  assert.ok(render);
  const entry = {
    type: "custom",
    customType: RECEIPT,
    data: "r1 approved",
    id: "e1",
    parentId: null,
    timestamp: "",
  } as const;
  for (const expanded of [false, true]) {
    const notice = render(entry, { expanded, keyText: () => "", keyHint: () => "" }, theme);
    assert.ok(notice);
    assert.deepEqual(notice.render(80), [`${expanded ? "▾" : "▸"} plan · r1 approved`]);
    assert.ok(notice.render(12).every(line => visibleWidth(line) <= 12));
  }
});
