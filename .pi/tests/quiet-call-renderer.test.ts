import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { createCallRenderer } from "../agent/extensions/quiet-transcript/call-renderer.ts";
import { createCallStore } from "../agent/extensions/quiet-transcript/call-store.ts";
import { readConfig, toolLevel, type ToolView } from "../agent/extensions/quiet-transcript/config.ts";

const th = {
  fg: (_role: string, text: string) => text,
  bold: (text: string) => text,
  italic: (text: string) => text,
  colors: {
    userMessageBg: { kind: "indexed", index: 0 },
    toolDiffAdded: { kind: "indexed", index: 2 },
    toolDiffRemoved: { kind: "indexed", index: 1 },
  },
  getColorMode: () => "256color",
} as Theme;
const keyText = () => "Ctrl+O";
const layout = { th, pad: "  ", width: 80, keyText };
const tool = (id: string, name: string) => ({ type: "toolCall", id, name });
const observation = (toolCallId: string, args: Readonly<Record<string, unknown>>) => ({
  toolCallId,
  args,
  cwd: "/project",
  executionStarted: false,
  isPartial: false,
  isError: false,
  durationMs: undefined,
});
const result = (text: string) => ({ content: [{ type: "text", text }], details: undefined });
const plain = (rows: readonly string[]) => rows.map(stripTerminalSequences).join("\n");

test("a one-call window folds the previous preview when a newer eligible call appears", () => {
  const config = readConfig({ inlineKeep: 1, levels: { example: "inline-until-done" } });
  const store = createCallStore(
    name => toolLevel(config, name),
    () => 0,
  );
  const { drawCall } = createCallRenderer(config, store.view, new Map(), () => 0);
  const draw = (id: string, view: ToolView = "collapsed") => plain(drawCall(id, layout, view));
  const response = {
    role: "assistant",
    content: [tool("before", "read"), tool("example", "example"), tool("after", "read")],
  };
  store.startRun();
  store.startMessage(response, false);
  store.observeRender("read", observation("before", { path: "a.txt" }), result("FIRST BODY"));
  const inline = { ...observation("example", { summary: "Example call" }), executionStarted: true };
  store.observeRender("example", { ...inline, isPartial: true }, result("PARTIAL BODY"));
  store.observeRender("read", observation("after", { path: "b.txt" }), result("LAST BODY"));
  assert.match(draw("before"), /read/);
  assert.match(draw("example"), /PARTIAL BODY/);
  assert.match(draw("after"), /read/);

  store.observeRender("example", inline, result("FINAL BODY"));
  assert.match(draw("example"), /FINAL BODY/);

  const next = { ...response, content: [...response.content, tool("next", "example")] };
  store.updateAssistant(next, false);
  store.observeRender("example", observation("next", {}), result("NEW BODY"));
  assert.match(draw("before"), /read 2.*example/);
  assert.equal(draw("example"), "");
  assert.equal(draw("after"), "");
  assert.match(draw("next"), /NEW BODY/);
  store.finishAssistant(next, false);
  store.settleRun();
  assert.match(draw("before"), /read 2.*example 2/);
  assert.equal(draw("next"), "");
  assert.match(draw("before", "expanded"), /FIRST BODY[\s\S]*FINAL BODY[\s\S]*LAST BODY[\s\S]*NEW BODY/);
});

test("the default window keeps five eligible calls open only during the current turn", () => {
  const config = readConfig({ levels: { example: "inline-until-done", ordinary: "inline" } });
  const store = createCallStore(name => toolLevel(config, name));
  const { drawCall } = createCallRenderer(config, store.view, new Map());
  const calls = [
    tool("a", "example"),
    tool("b", "example"),
    tool("c", "example"),
    tool("d", "example"),
    tool("f", "example"),
    tool("g", "example"),
    tool("x", "ordinary"),
    tool("y", "ordinary"),
  ];
  const response = { role: "assistant", content: calls };
  const hasOutput = (id: string) => plain(drawCall(id, layout, "collapsed")).includes(`BODY ${id}`);
  const visible = () => calls.filter(({ id }) => hasOutput(id)).map(({ id }) => id);

  store.startRun();
  store.startMessage(response, false);
  for (const { id, name } of calls) store.observeRender(name, observation(id, {}), result(`BODY ${id}`));
  assert.deepEqual(visible(), ["b", "c", "d", "f", "g", "x", "y"]);
  store.finishAssistant(response, false);
  store.settleRun();
  assert.deepEqual(visible(), []);

  const user = { role: "user" };
  const followup = { role: "assistant", content: [{ type: "thinking", thinking: "Check the next call" }, tool("e", "example")] };
  store.startRun();
  store.startMessage(user, false);
  store.startMessage(followup, false);
  store.observeRender("example", observation("e", {}), result("BODY e"));
  assert.deepEqual(visible(), []);
  assert.equal(hasOutput("e"), true);

  store.restoreBranch([response, user, followup].map(message => ({ type: "message", message })));
  assert.deepEqual(visible(), []);
  assert.equal(hasOutput("e"), false);
  assert.match(plain(drawCall("e", layout, "expanded")), /Check the next call[\s\S]*BODY e/);
});

test("live codemode keeps the Bash-sized output tail without shortening its script preview", () => {
  const config = readConfig({ levels: { codemode: "inline-until-done", bash: "inline-until-done" } });
  const store = createCallStore(name => toolLevel(config, name));
  const script = Array.from({ length: 10 }, (_, i) => `script-${i + 1}`);
  const output = Array.from({ length: 14 }, (_, i) => `result-${i + 1}`);
  const { drawCall } = createCallRenderer(
    config,
    store.view,
    new Map([
      [
        "codemode",
        {
          body: (_call, { maxRows }) => script.slice(0, maxRows),
        },
      ],
    ]),
  );
  const response = { role: "assistant", content: [tool("code", "codemode"), tool("shell", "bash")] };
  store.startRun();
  store.startMessage(response, false);
  store.observeRender("codemode", observation("code", {}), result(output.join("\n")));
  store.observeRender("bash", observation("shell", { command: "show results" }), result(output.join("\n")));
  const live = plain(drawCall("code", layout, "collapsed"));
  const shownResults = (text: string) => text.match(/\bresult-\d+\b/g);
  assert.deepEqual(live.match(/\bscript-\d+\b/g), script);
  assert.deepEqual(shownResults(live), output.slice(-5));
  assert.deepEqual(shownResults(plain(drawCall("shell", layout, "collapsed"))), output.slice(-5));
  assert.match(live, /9 earlier lines/);
  assert.deepEqual(shownResults(plain(drawCall("code", layout, "expanded"))), output);
});

test("persistent write previews keep their own block, line caps, and the configured key hint", () => {
  const config = readConfig({ writeLines: 1, levels: { write: "persistent" } });
  const store = createCallStore(name => toolLevel(config, name));
  const { drawCall } = createCallRenderer(config, store.view, new Map());
  store.restoreBranch([{ type: "message", message: { role: "assistant", content: [tool("pin", "write")] } }]);
  store.observeRender("write", observation("pin", { path: "story.txt", content: "first\nsecond\nthird" }), result("Success"));
  const collapsed = drawCall("pin", layout, "collapsed");
  assert.match(plain(collapsed), /story\.txt +\+3[\s\S]*1 \+ first[\s\S]*\+2 more lines +Ctrl\+O/);
  assert.doesNotMatch(plain(collapsed), /second|third/);
  const expanded = drawCall("pin", { ...layout, width: 45 }, "expanded");
  assert.match(plain(expanded), /first[\s\S]*second[\s\S]*third/);
  assert.ok(expanded.every(row => visibleWidth(row) <= 45));
});
