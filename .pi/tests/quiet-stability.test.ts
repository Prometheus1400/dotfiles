import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, TuiMainScreen, visibleWidth, type Component, type Terminal, type TUI } from "@earendil-works/pi-tui";
import { dockWorking } from "../agent/extensions/composer-layout/roles.ts";
import { createCallRenderer } from "../agent/extensions/quiet-transcript/call-renderer.ts";
import { createCallStore } from "../agent/extensions/quiet-transcript/call-store.ts";
import { readConfig, toolLevel } from "../agent/extensions/quiet-transcript/config.ts";
import { createWorkingIndicator } from "../agent/extensions/quiet-transcript/working.ts";

const th = { fg: (_role: string, text: string) => text, bold: (text: string) => text, italic: (text: string) => text } as Theme;
const d = { th, pad: " ", width: 100, keyText: () => "" };
const tool = (id: string, name = "read") => ({ type: "toolCall", id, name });
const message = (...content: unknown[]) => ({ role: "assistant", content });
const thought = (thinking: string) => ({ type: "thinking", thinking });
const result = (text: string) => ({ content: [{ type: "text", text }], details: undefined });
const observation = (toolCallId: string) => ({
  toolCallId,
  args: { path: `${toolCallId}.txt` },
  cwd: "/project",
  executionStarted: true,
  isPartial: false,
  isError: false,
  durationMs: 100,
});
const setup = () => {
  const config = readConfig({ levels: { thinking: "minimal", audit: "persistent" } });
  const store = createCallStore(name => toolLevel(config, name));
  const renderer = createCallRenderer(config, store.view, new Map());
  return { store, renderer, draw: (id: string) => renderer.drawCall(id, d, "collapsed").map(stripTerminalSequences) };
};

test("new thoughts and settle leave completed minimal rows unchanged", () => {
  const { store, draw } = setup();
  store.startRun();
  const first = message(thought("**Inspecting the cache**\nPrivate detail"), tool("a"));
  store.finishAssistant(first, false);
  store.observeRender("read", observation("a"), result("contents"));
  const before = draw("a");
  assert.match(before.join("\n"), /Inspecting the cache.*read/);
  assert.doesNotMatch(before.join("\n"), /Private detail/);

  const next = message(thought("**Checking the eviction path**"), tool("b"));
  store.startMessage(next, false);
  store.finishAssistant(next, false);
  store.observeRender("read", observation("b"), result("more contents"));
  assert.deepEqual(store.view.getSegment("a"), { ids: ["a"], live: true, tight: false });
  assert.deepEqual(store.view.getSegment("b"), { ids: ["b"], live: true, tight: true });
  assert.deepEqual(draw("a"), before);
  const after = draw("b");
  assert.match(after.join("\n"), /Checking the eviction path.*read/);
  store.settleRun();
  assert.deepEqual(draw("a"), before);
  assert.deepEqual(draw("b"), after);
});

test("back-to-back calls share one row across assistant messages", () => {
  const { store, draw } = setup();
  store.startRun();
  for (const id of ["a", "b", "c"]) {
    store.finishAssistant(message(tool(id, "bash")), false);
    store.observeRender("bash", observation(id), result("ok"));
  }
  assert.deepEqual(store.view.getSegment("c")?.ids, ["a", "b", "c"]);
  assert.match(draw("a").join("\n"), /bash 3/);
  assert.deepEqual([draw("b"), draw("c")], [[], []]);
});

test("hidden thinking does not split segments, and showing it regroups them", () => {
  let visible = false;
  const config = readConfig({ levels: { thinking: "minimal" } });
  const store = createCallStore(
    name => toolLevel(config, name),
    Date.now,
    () => visible,
  );
  store.restoreBranch([
    { type: "message", message: message(thought("**First**"), tool("a")) },
    { type: "message", message: message(thought("**Second**"), tool("b")) },
  ]);
  assert.deepEqual(store.view.getSegment("b"), { ids: ["a", "b"], live: false, tight: false });
  visible = true;
  assert.deepEqual(store.view.getSegment("b"), { ids: ["b"], live: false, tight: true });
});

test("segment rows stack only directly under another drawn segment row", () => {
  const config = readConfig({ levels: { thinking: "minimal", audit: "persistent", quiet: "hidden" } });
  const store = createCallStore(name => toolLevel(config, name));
  store.restoreBranch([
    { type: "message", message: message(thought("One"), tool("a"), { type: "text", text: "Reply" }) },
    { type: "message", message: message(thought("Two"), tool("b"), tool("c", "audit")) },
    { type: "message", message: message(thought("Three"), tool("d")) },
    { type: "message", message: message(thought("Four"), tool("e", "quiet")) },
    { type: "message", message: message(thought("Five"), tool("f")) },
  ]);
  assert.deepEqual(
    ["a", "b", "d", "e", "f"].map(id => store.view.getSegment(id)?.tight),
    [false, false, false, true, true],
  );
});

test("Collapsed keeps top-level and nested failure counts without output details", () => {
  for (const collapsedView of ["compact", "grouped", "auto"]) {
    const config = readConfig({ collapsedView });
    const store = createCallStore(name => toolLevel(config, name));
    const renderer = createCallRenderer(
      config,
      store.view,
      new Map([["codemode", { nested: () => [{ name: "read", failed: true, error: "NESTED-FAILURE" }] }]]),
    );
    store.restoreBranch([{ type: "message", message: message(tool("shell", "bash"), tool("code", "codemode")) }]);
    store.observeRender("bash", { ...observation("shell"), isError: true }, result("TOP-LEVEL-FAILURE\n}"));
    store.observeRender("codemode", observation("code"), result("script succeeded"));
    for (const width of [100, 38]) {
      const rows = renderer.drawCall("shell", { ...d, width }, "collapsed");
      const text = rows.map(stripTerminalSequences).join("\n");
      assert.doesNotMatch(text, /TOP-LEVEL-FAILURE|NESTED-FAILURE|script succeeded|╰|}/);
      assert.ok(rows.every(line => visibleWidth(line) <= width));
      if (width === 100) {
        assert.match(text, /1 failed/);
        assert.match(text, /1 nested failed/);
      }
    }
  }
});

test("out-of-order completions wait for earlier receipts, including persistent blocks", () => {
  const { store, draw } = setup();
  store.startRun();
  store.finishAssistant(message(tool("a"), tool("b"), tool("c", "audit")), false);
  store.observeRender("audit", observation("c"), result("completed first"));
  assert.deepEqual(draw("c"), []);
  store.observeRender("read", observation("a"), result("first"));
  assert.match(draw("a").join("\n"), /read/);
  assert.doesNotMatch(draw("a").join("\n"), /read 2/);
  assert.deepEqual(draw("c"), []);
  store.observeRender("read", observation("b"), result("second"));
  assert.match(draw("a").join("\n"), /read 2/);
  assert.match(draw("c").join("\n"), /audit/);
  const complete = [draw("a"), draw("c")];
  store.settleRun();
  assert.deepEqual([draw("a"), draw("c")], complete);
});

test("minimal partial output stays in the bounded live pane and never enters history", () => {
  const { store, renderer, draw } = setup();
  store.startRun();
  store.finishAssistant(message(tool("shell", "bash")), false);
  store.observeRender(
    "bash",
    { ...observation("shell"), isPartial: true },
    result(Array.from({ length: 8 }, (_, i) => `live-${i}`).join("\n")),
  );
  assert.deepEqual(draw("shell"), []);
  const live = renderer.drawLiveRows(th, store.activeMinimalCalls(), "", 30);
  assert.equal(live.length, 4);
  assert.match(live.join("\n"), /live-4[\s\S]*live-7/);
  assert.ok(live.every(line => visibleWidth(line) <= 30));
  assert.ok(live.every(line => /^[│╰]/.test(stripTerminalSequences(line))));
  store.observeRender("bash", observation("shell"), result("all passed"));
  assert.match(draw("shell").join("\n"), /bash/);
  assert.doesNotMatch(draw("shell").join("\n"), /live-|all passed/);
  assert.deepEqual(store.activeMinimalCalls(), []);
  assert.deepEqual(renderer.drawLiveRows(th, [], "", 30), []);
  const thinking = renderer.drawLiveRows(th, [], "**Checking**\n" + "a long thought ".repeat(20), 30);
  assert.ok(thinking.length <= 4 && thinking.length > 0);
  assert.ok(thinking.every(line => visibleWidth(line) <= 30));
});

test("live thinking shows a title once and reserves detail rows for additional text", () => {
  const { renderer } = setup();
  const live = (text: string, width = 80) => renderer.drawLiveRows(th, [], text, width).map(stripTerminalSequences);
  assert.deepEqual(live("**Checking the cache**"), ["╰ Checking the cache"]);
  assert.deepEqual(live("Checking the cache"), ["╰ Checking the cache"]);
  assert.deepEqual(live("**Checking the cache**", 10), ["╰ Checkin…"]);
  assert.deepEqual(live("**Checking the cache**\n\nReading metadata."), ["│ Checking the cache", "╰ Reading metadata."]);
  assert.match(live("checking the cache and reading metadata", 15).at(-1) ?? "", /metadata/);
});

test("bash preview keeps the last wrapped rows with wide text, tabs, and empty lines", () => {
  const { store, renderer } = setup();
  store.startRun();
  store.finishAssistant(message(tool("shell", "bash")), false);
  store.observeRender(
    "bash",
    { ...observation("shell"), isPartial: true },
    result("discard\nkeep\n\n\x1b[31m12345678漢字\x1b[0m\nx\ty\n\n"),
  );
  assert.deepEqual(renderer.drawLiveRows(th, store.activeMinimalCalls(), "", 10), ["│ keep", "│ 12345678", "│ 漢字", "╰ x  y"]);
});

test("a hidden call can host later visible calls without exposing itself", () => {
  const config = readConfig({ levels: { thinking: "minimal", quiet: "hidden" } });
  const store = createCallStore(name => toolLevel(config, name));
  const renderer = createCallRenderer(config, store.view, new Map());
  store.startRun();
  store.finishAssistant(message(tool("hidden", "quiet"), tool("visible")), false);
  store.observeRender("quiet", observation("hidden"), result("secret"));
  store.observeRender("read", observation("visible"), result("contents"));
  for (const view of ["collapsed", "expanded"] as const) {
    const drawn = renderer.drawCall("hidden", d, view).join("\n");
    assert.match(drawn, /read/);
    assert.doesNotMatch(drawn, /quiet|secret/);
    assert.deepEqual(renderer.drawCall("visible", d, view), []);
  }
});

test("Expanded keeps the question and answer while Collapsed keeps the receipt", () => {
  const config = readConfig({ levels: { thinking: "minimal", ask_user_question: "persistent" } });
  const store = createCallStore(name => toolLevel(config, name));
  const renderer = createCallRenderer(config, store.view, new Map());
  store.restoreBranch([{ type: "message", message: message(tool("ask", "ask_user_question")) }]);
  store.observeRender(
    "ask_user_question",
    {
      ...observation("ask"),
      args: { questions: [{ header: "View", question: "Which transcript view should be used?" }] },
    },
    { ...result("answered"), details: { answers: [{ questionIndex: 0, selected: ["Collapsed"] }] } },
  );
  const collapsed = renderer.drawCall("ask", d, "collapsed").join("\n");
  assert.match(collapsed, /Collapsed/);
  assert.doesNotMatch(collapsed, /Which transcript view/);
  assert.match(renderer.drawCall("ask", d, "expanded").join("\n"), /Collapsed[\s\S]*Which transcript view/);
});

test("read output is not copied into the live pane", () => {
  const { store, renderer } = setup();
  store.startRun();
  store.finishAssistant(message(tool("read")), false);
  store.observeRender("read", { ...observation("read"), isPartial: true }, result("file contents"));
  assert.deepEqual(renderer.drawLiveRows(th, store.activeMinimalCalls(), "", 80), []);
});

test("Expanded bounds bash output and generic presentation bodies", () => {
  const config = readConfig({ previewRows: { body: 2 } });
  const store = createCallStore(name => toolLevel(config, name));
  const renderer = createCallRenderer(config, store.view, new Map([["example", { body: () => ["body-1", "body-2", "body-3"] }]]));
  store.restoreBranch([{ type: "message", message: message(tool("shell", "bash"), tool("body", "example")) }]);
  const lines = Array.from({ length: 8 }, (_, i) => `output-${i}`);
  store.observeRender("bash", { ...observation("shell"), args: { command: "echo output" } }, result(lines.join("\n")));
  store.observeRender("example", observation("body"), result("not a preview"));
  const expanded = renderer.drawCall("shell", d, "expanded").join("\n");
  assert.match(expanded, /output-7/);
  assert.doesNotMatch(expanded, /output-[0-6]|body-3|not a preview/);
  assert.match(expanded, /body-1[\s\S]*body-2/);
  store.observeRender("bash", { ...observation("shell"), isError: true }, result(lines.join("\n")));
  const failed = renderer.drawCall("shell", d, "expanded").join("\n");
  assert.match(failed, /output-5[\s\S]*output-6[\s\S]*output-7/);
  assert.doesNotMatch(failed, /output-[0-4]/);
});

test("the working widget owns transient rows and clears without requesting a full redraw", () => {
  const widgets = new Map<string, Component>();
  const visibility: boolean[] = [];
  const widths: number[] = [];
  let detail: string[] = [];
  const working = createWorkingIndicator({
    drawWorkingRow: (_theme, _stats, _active, width) => {
      widths.push(width);
      return "working";
    },
    activeCalls: () => [],
    completedPreview: () => undefined,
    drawLiveRows: () => detail,
    showsThinking: () => true,
    hasActiveCalls: () => false,
    requestRender: () => assert.fail("no active call"),
  });
  working.bind({
    theme: th,
    setWorkingVisible: visible => {
      visibility.push(visible);
    },
    setWidget: (key, content) => {
      if (content === undefined) widgets.delete(key);
      else {
        assert.equal(typeof content, "function");
        if (typeof content !== "function") return;
        const component = content({} as TUI, th);
        assert.equal((component as unknown as Record<symbol, unknown>)[dockWorking], true);
        widgets.set(key, component);
      }
    },
  });
  try {
    working.startRun();
    assert.deepEqual(
      [...widgets.values()].flatMap(component => component.render(100)),
      ["working"],
    );
    detail = ["╰ detail"];
    working.tick();
    for (const width of [14, 100]) {
      assert.deepEqual(
        [...widgets.values()].flatMap(component => component.render(width)),
        ["working", "╰ detail"],
      );
      assert.equal(widths.at(-1), width);
    }
    assert.ok([...widgets.values()].flatMap(component => component.render(3)).every(line => visibleWidth(line) <= 3));
    working.settleRun();
    assert.equal(widgets.size, 0);
  } finally {
    working.stop();
  }
  assert.deepEqual(visibility, [false, true]);
});

test("the real main-screen renderer keeps scrollback across 30 minimal calls and pane removal", () => {
  const writes: string[] = [];
  const noop = () => {};
  const terminal: Terminal = {
    columns: 100,
    rows: 24,
    kittyProtocolActive: false,
    start: noop,
    stop: noop,
    drainInput: async () => {},
    write: data => {
      writes.push(data);
    },
    moveBy: noop,
    hideCursor: noop,
    showCursor: noop,
    clearLine: noop,
    clearFromCursor: noop,
    clearScreen: noop,
    setTitle: noop,
    setProgress: noop,
    setProgramStatus: noop,
  };
  const tui = new TuiMainScreen(terminal);
  const { store, renderer, draw } = setup();
  const ids: string[] = [];
  const history = Array.from({ length: 120 }, (_, i) => `history row ${i}`);
  let live: readonly string[] = [];
  tui.addChild({
    render: () => [...history, ...ids.flatMap(draw), ...live, "composer", "footer"],
    invalidate() {},
  });
  tui.renderNow();
  const initialRedraws = tui.fullRedraws;
  writes.length = 0;
  store.startRun();
  try {
    for (let i = 0; i < 30; i++) {
      const id = `call-${i}`;
      ids.push(id);
      store.finishAssistant(message(thought(`**Checking batch ${i}**`), tool(id, "bash")), false);
      store.observeRender("bash", { ...observation(id), isPartial: true }, result("working\n".repeat(8)));
      live = ["working row", ...renderer.drawLiveRows(th, store.activeMinimalCalls(), "", terminal.columns)];
      tui.renderNow();
      store.observeRender("bash", observation(id), result("all passed"));
      live = ["working row"];
      tui.renderNow();
    }
    store.settleRun();
    live = [];
    tui.renderNow();
    assert.equal(tui.fullRedraws, initialRedraws);
    assert.doesNotMatch(writes.join(""), /\x1b\[3J/);
  } finally {
    tui.stop();
  }
});
