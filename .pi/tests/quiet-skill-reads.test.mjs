import assert from "node:assert/strict";
import { test } from "node:test";
import quietTranscript from "../agent/extensions/quiet-transcript.ts";
import { publishToolPresentation, requestQuietTranscript } from "../agent/extensions/quiet-transcript/api.ts";

const theme = { fg: (_role, text) => text, bold: text => text, italic: text => text };

let fixtureId = 0;
function setup(quietTranscriptSettings, calls, publish = () => {}, thinking) {
  const handlers = new Map();
  const listeners = new Map();
  const events = {
    on: (channel, handler) => {
      const channelListeners = listeners.get(channel) ?? new Set();
      listeners.set(channel, channelListeners.add(handler));
      return () => channelListeners.delete(handler);
    },
    emit: (channel, payload) => {
      for (const handler of listeners.get(channel) ?? []) handler(payload);
    },
  };
  let resolveRenderer;
  let handler;
  let toolsExpanded = false;
  const notifications = [];
  const statuses = new Map();
  const inputHandlers = new Set();
  let focused = true;
  const composer = { getText() {}, setText() {}, handleInput() {} };
  const tui = { requestRender() {}, hasOverlay: () => false, getFocusedComponent: () => (focused ? composer : null) };
  const ui = {
    theme,
    onTerminalInput: fn => {
      inputHandlers.add(fn);
      return () => inputHandlers.delete(fn);
    },
    setWidget: (_key, factory) => factory?.(tui),
    setHiddenThinkingLabel() {},
    getToolsExpanded: () => toolsExpanded,
    setToolsExpanded: value => {
      toolsExpanded = value;
    },
    notify: (...args) => notifications.push(args),
    setStatus: (key, value) => (value === undefined ? statuses.delete(key) : statuses.set(key, value)),
  };
  quietTranscript({
    events,
    getSettings: () => ({ quietTranscript: quietTranscriptSettings }),
    registerToolRenderer: resolver => {
      resolveRenderer = resolver;
    },
    registerCommand: (_name, command) => {
      handler = command.handler;
    },
    registerMessageRenderer() {},
    registerEntryRenderer() {},
    registerMarkdownTransformer() {},
    on: (event, handler) => handlers.set(event, handler),
  });
  publish(events);
  const content = calls.map(call => ({
    type: "toolCall",
    id: `call-${++fixtureId}`,
    ...(typeof call === "string" ? { name: "read", arguments: { path: call } } : call),
  }));
  const sessionManager = {
    getBranch: () => [
      {
        type: "message",
        message: {
          role: "assistant",
          content: thinking ? [{ type: "thinking", thinking }, ...content] : content,
        },
      },
    ],
  };
  handlers.get("session_start")({}, { mode: "rpc", hasUI: false, sessionManager });
  const native = {};
  return {
    events,
    native: resolveRenderer(content[0].name, () => native) === native,
    command: (args = "") => handler(args, { hasUI: true, ui }),
    toggleExpanded: () => ui.setToolsExpanded(!toolsExpanded),
    startTui: () => handlers.get("session_start")({}, { mode: "tui", hasUI: true, ui, sessionManager }),
    stopTui: () => handlers.get("session_shutdown")(),
    setFocused: value => {
      focused = value;
    },
    sendKey: data => [...inputHandlers].some(fn => fn(data)?.consume),
    notifications,
    statuses,
    render(expanded = toolsExpanded, failed = false) {
      return content
        .flatMap(({ id, name, arguments: args, output = "File preview", details, isError, isPartial = false }, i) => {
          const renderer = resolveRenderer(name, () => native);
          if (renderer === native) return [];
          const context = {
            toolCallId: id,
            args,
            cwd: "/project",
            expanded,
            outputPad: 1,
            isPartial,
            isError: isError ?? (failed && i === 0),
            invalidate() {},
            keyText: () => "",
          };
          renderer.renderResult({ content: [{ type: "text", text: output }], details }, {}, theme, context);
          return [renderer.renderCall(args, theme, context)];
        })
        .flatMap(row => row.render(100))
        .join("\n");
    },
  };
}

test("another transcript gets its own quiet rows and cycles the same views", () => {
  const h = setup({}, ["README.md"]);
  const quiet = requestQuietTranscript(h.events);
  assert.ok(quiet);
  const args = { path: "CHILD.md" };
  quiet.restore([{ role: "assistant", content: [{ type: "toolCall", id: "child-1", name: "read", arguments: args }] }]);
  const renderer = quiet.renderersFor("read");
  assert.equal(renderer?.renderShell, "self");
  const context = {
    toolCallId: "child-1",
    args,
    cwd: "/project",
    expanded: false,
    outputPad: 1,
    isPartial: false,
    isError: false,
    invalidate() {},
    keyText: () => "",
  };
  renderer.renderResult({ content: [{ type: "text", text: "child preview" }] }, {}, theme, context);
  const row = expanded =>
    renderer
      .renderCall(args, theme, { ...context, expanded })
      .render(100)
      .join("\n");
  assert.equal(row(false), h.render(false));
  assert.match(row(true), /CHILD\.md[\s\S]*child preview/);
  assert.doesNotMatch(h.render(true), /CHILD/);
  assert.deepEqual(
    [quiet.nextViewLabel(false), quiet.cycleView(false), quiet.cycleView(false), quiet.cycleView(true)],
    [
      "highlights",
      { expanded: false, label: "highlights" },
      { expanded: true, label: "expanded" },
      { expanded: false, label: "collapsed" },
    ],
  );
  assert.equal(requestQuietTranscript(setup({ levels: { read: "native" } }, ["README.md"]).events)?.renderersFor("read"), undefined);
  assert.equal(requestQuietTranscript({ on() {}, emit() {} }), undefined);
});

test("skill reads get their own label and keep normal read previews and failures", () => {
  const h = setup({ skillReads: true }, [".agents/skills/rex/SKILL.md", "README.md"]);
  assert.match(h.render(false), /skill: rex.*\bread\b/);
  assert.match(h.render(true, true), /skill: rex/);
  assert.match(h.render(true, true), /failed/);
  assert.match(h.render(true), /File preview/);
  assert.match(h.render(true), /read +README\.md/);
});

test("grouped summaries show skill names and the option respects read visibility", () => {
  const paths = ["/skills/rex/SKILL.md", "/skills/plans/SKILL.md", "notes/NOT-SKILL.md"];
  const h = setup({ skillReads: true, collapsedView: "grouped" }, paths);
  assert.match(h.render(false), /skill 2.*rex, plans/);
  assert.match(h.render(false), /read 1.*NOT-SKILL\.md/);
  assert.match(setup({ skillReads: true, collapsedView: "grouped" }, paths.slice(0, 1)).render(false), /skill: rex/);
  assert.doesNotMatch(setup({}, paths).render(false), /\bskill\b/);
  assert.equal(setup({ skillReads: true, levels: { read: "hidden" } }, paths).render(false), "");
  assert.equal(setup({ skillReads: true, levels: { read: "native" } }, paths).native, true);
});

test("an extension can present an exact tool name without replacing transcript folding", () => {
  const calls = [
    { name: "mcp__sample__check", arguments: { suite: "unit" } },
    { name: "mcp__sample__other", arguments: {} },
  ];
  const publish = events => {
    publishToolPresentation(events, calls[0].name, {
      label: "\x1b[31mChecks\x1b[0m",
      icon: "✓",
      color: "success",
      summarize: ({ suite }, cwd) => `${suite}\n${cwd}`,
    });
    publishToolPresentation(events, calls[0].name, { label: "Duplicate" });
  };
  const h = setup({ collapsedView: "grouped" }, calls, publish);
  assert.match(h.render(false), /✓ Checks 1.*unit \/project/);
  assert.match(h.render(false), /\bmcp 1\b/);
  assert.doesNotMatch(h.render(false), /Duplicate|File preview|\x1b\[31m/);
  assert.match(h.render(true), /Checks +unit \/project/);
  assert.match(h.render(true), /File preview/);

  for (const level of ["native", "hidden"]) {
    const h = setup({ levels: { [calls[0].name]: level } }, calls.slice(0, 1), publish);
    assert.equal(h.native, level === "native");
    assert.equal(h.render(false), "");
  }
});

test("a throwing summary falls back to the built-in detail", () => {
  const h = setup({ collapsedView: "grouped" }, ["README.md"], events => {
    publishToolPresentation(events, "read", {
      label: "File",
      summarize() {
        throw new Error("fixture");
      },
    });
  });
  assert.match(h.render(false), /File 1.*README\.md/);
});

const fixture = (name, args, output, rest = {}) => ({ name, arguments: args, output, ...rest });

test("Highlights keeps chronological folded runs around bounded failure and agent previews", async () => {
  const error = Array.from({ length: 14 }, (_, i) => `FAILURE-${i + 1}!`).join("\n");
  const h = setup(
    { collapsedView: "grouped" },
    [
      fixture("read", { path: "before.ts" }, "FIRST-READ-BODY"),
      fixture("bash", { command: "check-all" }, error, { isError: true }),
      fixture("web_search", { query: "reference" }, "SEARCH-BODY"),
      fixture("subagent", { label: "Review checks" }, "AGENT-BODY"),
      fixture("read", { path: "after.ts" }, "SECOND-READ-BODY"),
    ],
    events => publishToolPresentation(events, "subagent", { highlight: true }),
  );
  assert.doesNotMatch(h.render(), /FAILURE-|AGENT-BODY|READ-BODY|SEARCH-BODY/);
  await h.command(); // Collapsed → Highlights.
  const highlights = h.render();
  assert.match(highlights, /before\.ts[\s\S]*FAILURE-14![\s\S]*reference[\s\S]*AGENT-BODY[\s\S]*after\.ts/);
  assert.match(highlights, /8 earlier lines/);
  assert.doesNotMatch(highlights, /FAILURE-8!|READ-BODY|SEARCH-BODY/);
  h.toggleExpanded(); // A native expansion still opens all.
  assert.match(h.render(), /FIRST-READ-BODY[\s\S]*SEARCH-BODY[\s\S]*SECOND-READ-BODY/);
  h.toggleExpanded(); // Collapsing natively lands on Collapsed, as Pi's status says.
  assert.doesNotMatch(h.render(), /FAILURE-|AGENT-BODY|READ-BODY|SEARCH-BODY/);
  await h.command(); // Collapsed → Highlights.
  assert.equal(h.render(), highlights);
  await h.command(); // Highlights → Expanded.
  assert.match(h.render(), /SEARCH-BODY/);
  await h.command(); // Expanded → Collapsed.
  assert.doesNotMatch(h.render(), /FAILURE-|AGENT-BODY|READ-BODY|SEARCH-BODY/);
  await h.command("unknown");
  assert.deepEqual(h.notifications.at(-1), ["Usage: /tool-view [collapsed|highlights|expanded]", "warning"]);
});

test("user overrides take precedence on successes, but not over failures or hidden/native levels", async () => {
  const h = setup(
    {
      highlights: { subagent: false, read: true, bash: false, suppressed: true, delegated: true },
      levels: { suppressed: "hidden", delegated: "native" },
    },
    [
      fixture("subagent", { label: "Review checks" }, "AGENT-BODY"),
      fixture("read", { path: "selected.ts" }, "SELECTED-BODY"),
      fixture("bash", { command: "check-all" }, "FAILURE-BODY", { isError: true }),
      fixture("suppressed", {}, "HIDDEN-BODY", { isError: true }),
      fixture("delegated", {}, "NATIVE-BODY", { isError: true }),
    ],
    events => publishToolPresentation(events, "subagent", { highlight: true }),
  );
  await h.command("highlights");
  const out = h.render();
  assert.match(out, /SELECTED-BODY[\s\S]*FAILURE-BODY/);
  assert.doesNotMatch(out, /AGENT-BODY|HIDDEN-BODY|NATIVE-BODY|suppressed|delegated/);
});

test("Highlights shows completed question receipts without opening choices or pending results", async () => {
  const h = setup({ highlights: { example: true } }, [
    fixture(
      "ask_user_question",
      { questions: [{ header: "Settings", question: "Where to save?", options: [{ label: "Session only" }] }] },
      "",
      {
        details: { answers: [{ questionIndex: 0, answer: "Project" }] },
      },
    ),
    fixture("example", {}, "PENDING-BODY", { isPartial: true }),
  ]);
  await h.command("highlights");
  assert.match(h.render(), /Settings +✓ Project/);
  assert.doesNotMatch(h.render(), /Session only|PENDING-BODY/);
});

test("Highlights previews thinking and keeps successful bash and codemode folded", async () => {
  const h = setup(
    {},
    [
      fixture("bash", { command: "check-all" }, "BASH-BODY"),
      fixture("codemode", { code: "return 1" }, "CODEMODE-BODY"),
      fixture("bash", { command: "check-all" }, "FAILURE-BODY", { isError: true }),
    ],
    undefined,
    "Weighing the options",
  );
  assert.doesNotMatch(h.render(), /Weighing the options/);
  await h.command("highlights");
  const highlights = h.render();
  assert.match(highlights, /thinking · Weighing the options[\s\S]*▾ .*bash[\s\S]*FAILURE-BODY/);
  assert.doesNotMatch(highlights, /thinking 1|BASH-BODY|CODEMODE-BODY|return 1/);
});

test("Expanded draws the whole thought; Collapsed labels thinking above a persistent block", async () => {
  const thought = "Weighing the options\nSECOND-THOUGHT-LINE";
  const folded = setup({}, [fixture("bash", { command: "check-all" }, "BASH-BODY")], undefined, thought);
  folded.toggleExpanded();
  assert.match(folded.render(), /Weighing the options *\n.*SECOND-THOUGHT-LINE[\s\S]*BASH-BODY/);

  const own = setup({ levels: { bash: "persistent" } }, [fixture("bash", { command: "own-block" }, "OWN-BODY")], undefined, thought);
  assert.match(own.render(), /▸ .*thinking[\s\S]*own-block/);
  assert.doesNotMatch(own.render(), /Weighing the options/);
  await own.command("highlights");
  assert.match(own.render(), /thinking · Weighing the options[\s\S]*own-block/);
  own.toggleExpanded();
  assert.match(own.render(), /Weighing the options *\n.*SECOND-THOUGHT-LINE[\s\S]*own-block/);
});

test("Ctrl+O cycles all three states only from the composer and is removed on shutdown", () => {
  const h = setup({}, [
    fixture("read", { path: "example.ts" }, "READ-BODY"),
    fixture("bash", { command: "check-all" }, "FAILURE-BODY", { isError: true }),
  ]);
  const ctrlO = "\x0f";
  h.startTui();
  h.startTui(); // Restarting must replace the listener.
  try {
    h.setFocused(false);
    assert.equal(h.sendKey(ctrlO), false);
    assert.doesNotMatch(h.render(), /READ-BODY|FAILURE-BODY/);
    h.setFocused(true);
    const status = () => h.statuses.get("tool-view")?.replace(/\x1b\[[0-9;]*m/g, "");
    assert.equal(status(), "tools collapsed");
    assert.equal(h.sendKey("o"), false);
    assert.equal(h.sendKey(ctrlO), true);
    assert.match(h.render(), /FAILURE-BODY/);
    assert.doesNotMatch(h.render(), /READ-BODY/);
    assert.equal(status(), "tools highlights");
    assert.equal(h.sendKey(ctrlO), true);
    assert.match(h.render(), /READ-BODY/);
    assert.equal(status(), "tools expanded");
    assert.equal(h.sendKey(ctrlO), true);
    assert.doesNotMatch(h.render(), /READ-BODY|FAILURE-BODY/);
    assert.equal(status(), "tools collapsed");
  } finally {
    h.stopTui();
  }
  assert.equal(h.sendKey(ctrlO), false);
  assert.equal(h.statuses.has("tool-view"), false);
});
