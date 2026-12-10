import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightCode, initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import codemodeView from "../agent/extensions/codemode-view/index.ts";
import { collectToolPresentations } from "../agent/extensions/quiet-transcript/api.ts";
import { createCallRenderer, drawInlineThinking } from "../agent/extensions/quiet-transcript/call-renderer.ts";
import { createCallStore } from "../agent/extensions/quiet-transcript/call-store.ts";
import { readConfig, toolLevel, type ToolView } from "../agent/extensions/quiet-transcript/config.ts";
import { withRight } from "../agent/extensions/quiet-transcript/draw.ts";
import { fakePi } from "./fake-pi.ts";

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
  const expanded = ["before", "example", "after", "next"].map(id => draw(id, "expanded")).join("\n");
  assert.match(expanded, /read +a\.txt[\s\S]*example[\s\S]*read +b\.txt[\s\S]*example/);
  assert.doesNotMatch(expanded, /FIRST BODY|FINAL BODY|LAST BODY|NEW BODY/);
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
  assert.match(plain(drawCall("e", layout, "expanded")), /Check the next call[\s\S]*example/);
  assert.doesNotMatch(plain(drawCall("e", layout, "expanded")), /BODY e/);
});

test("open collapsed codemode shows the script and nested calls, and result text only for errors", () => {
  const config = readConfig({ levels: { codemode: "inline-until-done", bash: "inline-until-done" } });
  const store = createCallStore(name => toolLevel(config, name));
  const script = Array.from({ length: 10 }, (_, i) => `// script-${i + 1}`);
  const output = Array.from({ length: 14 }, (_, i) => `result-${i + 1}`);
  const pi = fakePi({ settings: { codemodeView: { format: false } } });
  codemodeView(pi);
  const { drawCall } = createCallRenderer(config, store.view, collectToolPresentations(pi.events));
  const response = { role: "assistant", content: [tool("code", "codemode"), tool("shell", "bash")] };
  store.startRun();
  store.startMessage(response, false);
  const call = { ...observation("code", { code: script.join("\n") }), executionStarted: true };
  const payload = { ...result(output.join("\n")), details: { calls: [{ name: "nested_probe", status: "ok" }] } };
  const shownResults = (text: string) => text.match(/\bresult-\d+\b/g);
  const assertCollapsed = () => {
    for (const width of [layout.width, 38]) {
      const lines = drawCall("code", { ...layout, width }, "collapsed");
      const text = plain(lines);
      for (const line of script) assert.ok(text.includes(line));
      assert.match(text, /✓ nested_probe/);
      assert.doesNotMatch(text, /result-|Script completed|earlier lines|more lines/);
      assert.ok(lines.every(row => visibleWidth(row) <= width));
    }
  };

  store.observeRender("codemode", { ...call, isPartial: true }, payload);
  assertCollapsed();
  assert.equal(shownResults(plain(drawCall("code", layout, "expanded"))), null);

  store.observeRender("codemode", call, {
    ...payload,
    content: [{ type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }, ...payload.content],
  });
  assertCollapsed();
  const expanded = plain(drawCall("code", layout, "expanded"));
  assert.equal(shownResults(expanded), null);
  assert.match(expanded, /script-3[\s\S]*\+7 more lines[\s\S]*nested_probe/);
  assert.doesNotMatch(expanded, /script-4/);

  const caught = "Script completed\nWall time 0.1 seconds\nOutput:\n\nTypeError: tools.missing does not exist.\nat line 2";
  store.observeRender("codemode", call, { ...payload, content: [{ type: "text", text: caught }] });
  const caughtText = plain(drawCall("code", layout, "collapsed"));
  assert.match(caughtText, /TypeError: tools\.missing does not exist\.[\s\S]*… 1 more lines/);
  assert.doesNotMatch(caughtText, /Script completed|at line 2/);

  store.observeRender("bash", observation("shell", { command: "show results" }), result(output.join("\n")));
  assert.deepEqual(shownResults(plain(drawCall("shell", layout, "collapsed"))), output.slice(-5));

  store.observeRender("codemode", { ...call, isError: true }, result("script failed"));
  assert.match(plain(drawCall("code", layout, "collapsed")), /script failed/);
  store.finishAssistant(response, false);
  store.settleRun();
  assert.match(plain(drawCall("code", layout, "expanded")), /script failed/);
});

test("persistent write previews keep their own bounded block in both views", () => {
  const config = readConfig({ writeLines: 1, levels: { write: "persistent" } });
  const store = createCallStore(name => toolLevel(config, name));
  const { drawCall } = createCallRenderer(config, store.view, new Map());
  store.restoreBranch([{ type: "message", message: { role: "assistant", content: [tool("pin", "write")] } }]);
  store.observeRender("write", observation("pin", { path: "story.txt", content: "first\nsecond\nthird" }), result("Success"));
  const collapsed = drawCall("pin", layout, "collapsed");
  assert.match(plain(collapsed), /story\.txt +\+3[\s\S]*1 \+ first[\s\S]*\+2 more lines/);
  assert.doesNotMatch(plain(collapsed), /second|third/);
  const expanded = drawCall("pin", { ...layout, width: 45 }, "expanded");
  assert.match(plain(expanded), /first[\s\S]*\+2 more lines/);
  assert.doesNotMatch(plain(expanded), /second|third|Ctrl\+O/);
  assert.ok(expanded.every(row => visibleWidth(row) <= 45));
});

test("an open inline call carries its folded thought while it runs, as it does once settled", () => {
  const config = readConfig({ levels: { thinking: "inline-until-done", example: "inline" } });
  const store = createCallStore(
    name => toolLevel(config, name),
    () => 0,
  );
  const { drawCall } = createCallRenderer(config, store.view, new Map(), () => 0);
  const draw = (view: ToolView) => plain(drawCall("example", layout, view));
  const message = {
    role: "assistant",
    timestamp: 1,
    content: [{ type: "thinking", thinking: "**PLAN-HEADLINE**\ndetail" }, tool("example", "example")],
  };
  store.startRun();
  store.finishAssistant(message, false);
  const running = { ...observation("example", { summary: "Example call" }), executionStarted: true };
  store.observeRender("example", { ...running, isPartial: true }, result("PARTIAL BODY"));
  for (const view of ["collapsed", "expanded"] as const) {
    assert.match(draw(view), /PLAN-HEADLINE[\s\S]*Example call/);
  }
  store.observeRender("example", running, result("FINAL BODY"));
  store.settleRun();
  for (const view of ["collapsed", "expanded"] as const) assert.match(draw(view), /PLAN-HEADLINE/);
});

test("a zero preview cap draws no preview rows", () => {
  const lines = ["  one", "  two", "  three"];
  assert.deepEqual(plain(drawInlineThinking(layout, lines, true, 0)).match(/one|two|three/g), null);
  assert.equal(drawInlineThinking(layout, lines, true, 2).filter(line => /two|three/.test(line)).length, 2);

  const pi = fakePi({ settings: { codemodeView: { format: false } } });
  codemodeView(pi);
  const body = collectToolPresentations(pi.events).get("codemode")!.body!;
  const call = { args: { code: "// a\n// b\n// c" }, status: "pending", details: undefined, output: "" } as const;
  for (const view of ["live", "expanded"] as const) {
    assert.deepEqual(body(call, { th, maxRows: 0, view }), []);
    assert.equal(body(call, { th, maxRows: 2, view })?.length, 2);
  }
});

test("narrow headers drop the right-hand metadata instead of overflowing", () => {
  const right = "12 lines  3.4s";
  for (const width of [9, 20, 25]) {
    const line = withRight({ ...layout, width }, "read  some/long/path.ts", right);
    assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    assert.doesNotMatch(line, /3\.4s/);
  }
  assert.match(withRight({ ...layout, width: 60 }, "read  a.ts", right), /a\.ts\s+12 lines {2}3\.4s$/);
});

test("the working row keeps the newest nested call's status", () => {
  const config = readConfig({});
  for (const [glyph, status] of [
    ["✓", "ok"],
    ["✗", "error"],
    ["⊘", "cancelled"],
    ["…", "pending"],
  ] as const) {
    const store = createCallStore(name => toolLevel(config, name));
    const nested = () => [
      { name: "first", status: "ok" as const },
      { name: `call-${status}`, status },
    ];
    const renderer = createCallRenderer(config, store.view, new Map([["codemode", { nested }]]));
    store.startRun();
    store.startMessage({ role: "assistant", content: [tool("code", "codemode")] }, false);
    store.observeRender("codemode", { ...observation("code", { code: "1" }), executionStarted: true, isPartial: true }, result(""));
    const row = plain([renderer.drawWorkingRow(th, { elapsedMs: 0, tokens: 0, estimated: false }, store.activeMinimalCalls(), 120, "")]);
    assert.match(row, new RegExp(`› ${glyph} call-${status}`));
    assert.doesNotMatch(row, /first/);
  }
});

test("the working row highlights an unfinished codemode script before truncation", () => {
  initTheme("dark");
  const config = readConfig({ levels: { codemode: "minimal" } });
  const store = createCallStore(name => toolLevel(config, name));
  const pi = fakePi({ settings: { codemodeView: { format: false } } });
  codemodeView(pi);
  const renderer = createCallRenderer(config, store.view, collectToolPresentations(pi.events), () => 0);
  const code = 'const out = await tools.read({ path: "src/漢字';
  store.startRun();
  store.startMessage({ role: "assistant", content: [tool("code", "codemode")] }, false);
  store.observeRender("codemode", { ...observation("code", { code }), isPartial: true });
  const draw = (width: number) =>
    renderer.drawWorkingRow(th, { elapsedMs: 0, tokens: 0, estimated: false }, store.activeMinimalCalls(), width, "");

  const [highlighted] = highlightCode(code, "javascript");
  assert.ok(highlighted && highlighted !== code);
  assert.ok(draw(120).includes(highlighted));
  const narrow = draw(40);
  assert.ok(narrow.includes(highlightCode("const", "javascript")[0]!));
  assert.match(stripTerminalSequences(narrow), /const .*…/);
  assert.ok(visibleWidth(narrow) <= 40);
});
