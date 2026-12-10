import assert from "node:assert/strict";
import test from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { createWorkingIndicator } from "../working.ts";

const th = { fg: (_role: string, text: string) => text, bold: (text: string) => text, italic: (text: string) => text } as Theme;

test("the widget is one row high whatever the call or message", () => {
  let widget: Component | undefined;
  const working = createWorkingIndicator({
    drawWorkingRow: () => "working",
    activeCalls: () => [],
    completedPreview: () => undefined,
    showsThinking: () => true,
    hasActiveCalls: () => false,
    requestRender: () => {},
  });
  working.bind({
    theme: th,
    setWorkingVisible: () => {},
    setWidget: (_key, content) => {
      widget = typeof content === "function" ? content({} as TUI, th) : undefined;
    },
  });
  try {
    working.startRun();
    assert.deepEqual(widget?.render(20), ["working"]);
    working.beginMessage();
    working.noteMessage({
      role: "assistant",
      content: [{ type: "text", text: "1\n2\n3\n4\n5\n6" }],
      usage: { output: 1, totalTokens: 1 },
    } as never);
    assert.deepEqual(widget?.render(20), ["working"]);
  } finally {
    working.stop();
  }
});
