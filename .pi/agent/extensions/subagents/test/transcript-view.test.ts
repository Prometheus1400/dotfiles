import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import type { QuietTranscript } from "../../quiet-transcript/api.ts";
import { createTranscriptView, type TranscriptSource } from "../transcript-view.ts";

const tui = { requestRender() {} } as unknown as TUI;
const theme = {} as Theme;
const source = (messages: unknown[]): TranscriptSource => ({
  messages: () => messages as ReturnType<TranscriptSource["messages"]>,
  streaming: () => undefined,
  running: () => false,
  subscribe: () => () => {},
  toolDefinition: () => undefined,
  cwd: process.cwd(),
  display: { outputPad: 0, hideThinking: false, codeBlockIndent: "  " },
});
const image = { type: "image", data: "", mimeType: "image/png" };

test("image-only user messages show attachment labels", () => {
  initTheme("dark");
  const view = createTranscriptView(source([{ role: "user", content: [image, image] }]), tui, { theme, changed() {} });
  assert.match(stripVTControlCharacters(view.render(60).join("\n")), /\[Image 1\] \[Image 2\]/);
  view.dispose();
});

test("quiet live rows follow the transcript", () => {
  initTheme("dark");
  const quiet = {
    renderersFor: () => undefined,
    restore() {},
    observe() {},
    liveRows: (_theme: Theme, width: number) => [`live ${width}`],
    cycleView: () => ({ expanded: false, label: "collapsed" }),
    nextViewLabel: () => "expanded",
  } satisfies QuietTranscript;
  const view = createTranscriptView(source([{ role: "user", content: "hi" }]), tui, { quiet, theme, changed() {} });
  const lines = stripVTControlCharacters(view.render(40).join("\n")).split("\n").filter(Boolean);
  assert.equal(lines.at(-1), "live 40");
  view.dispose();
});
