import assert from "node:assert/strict";
import { test } from "node:test";
import { AssistantMessageComponent, getMarkdownTheme, initTheme, InteractiveMode, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, stripTerminalSequences } from "@earendil-works/pi-tui";
import { createCallRenderer } from "../agent/extensions/quiet-transcript/call-renderer.ts";
import { createCallStore } from "../agent/extensions/quiet-transcript/call-store.ts";
import { readConfig, toolLevel } from "../agent/extensions/quiet-transcript/config.ts";
import { mountInlineThinking } from "../agent/extensions/quiet-transcript/thinking-mount.ts";

type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];
const th = { fg: (_role: string, text: string) => text, bold: (text: string) => text, italic: (text: string) => text } as Theme;
const response = (content: AssistantMessage["content"]): AssistantMessage => ({
  role: "assistant",
  api: "anthropic-messages",
  provider: "anthropic",
  model: "test",
  content,
  timestamp: 1,
  stopReason: "stop",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});
const thought = { type: "thinking", thinking: "**THOUGHT-HEADLINE**\nTHOUGHT-DETAIL" } as const;
const reply = { type: "text", text: "REPLY" } as const;
const plain = (component: AssistantMessageComponent) => component.render(80).map(stripTerminalSequences);

for (const level of ["minimal", "inline", "inline-until-done", "persistent", "hidden"] as const) {
  test(`Pi's native thinking toggle gates ${level} thinking without hiding replies or changing its policy`, t => {
    initTheme("dark", false);
    let hidden = false;
    const config = readConfig({ levels: { thinking: level } });
    const originalSetter = AssistantMessageComponent.prototype.setHideThinkingBlock;
    const mount = mountInlineThinking(
      level,
      name => toolLevel(config, name),
      () => th,
      (_message, expanded) => expanded,
      () => false,
      4,
      () => !hidden,
    );
    t.after(() => {
      mount.dispose();
      assert.equal(AssistantMessageComponent.prototype.setHideThinkingBlock, originalSetter);
    });
    const message = response([thought, reply]);
    const component = new AssistantMessageComponent(message, false, getMarkdownTheme());
    component.updateContent(message, true);
    const thoughtOnly = new AssistantMessageComponent(response([thought]), false, getMarkdownTheme());
    const textOnly = new AssistantMessageComponent(response([reply]), false, getMarkdownTheme());
    const shown = plain(component);
    assert.match(shown.join("\n"), /REPLY/);
    if (level === "hidden") assert.doesNotMatch(shown.join("\n"), /THOUGHT|thinking/);
    else assert.match(shown.join("\n"), /THOUGHT-HEADLINE/);

    const notifications: string[] = [];
    const chat = Object.assign(Object.create(InteractiveMode.prototype), {
      runtimeHost: {
        session: {
          settingsManager: {
            setHideThinkingBlock(value: boolean) {
              hidden = value;
            },
          },
        },
      },
      hideThinkingBlock: hidden,
      chatContainer: new Container(),
      ui: { requestRender() {} },
      showStatus: (message: string) => notifications.push(message),
    });
    chat.chatContainer.addChild(component);
    chat.chatContainer.addChild(thoughtOnly);
    chat.toggleThinkingBlockVisibility();
    assert.equal(hidden, true);
    assert.deepEqual(plain(component), plain(textOnly));
    assert.deepEqual(plain(thoughtOnly), []);
    chat.toggleThinkingBlockVisibility();
    assert.equal(hidden, false);
    assert.deepEqual(plain(component), shown);
    assert.deepEqual(notifications, ["Thinking blocks: hidden", "Thinking blocks: visible"]);
    assert.deepEqual(message.content, [thought, reply]);
    assert.equal(toolLevel(config, "thinking"), level);

    if (level === "inline-until-done") {
      component.updateContent(message, false);
      const folded = plain(component);
      assert.match(folded.join("\n"), /▸ thinking/);
      assert.doesNotMatch(folded.join("\n"), /THOUGHT-DETAIL/);
      chat.toggleThinkingBlockVisibility();
      assert.deepEqual(plain(component), plain(textOnly));
      chat.toggleThinkingBlockVisibility();
      assert.deepEqual(plain(component), folded);
    }
  });
}

test("minimal headlines captured while hidden return when thinking becomes visible", t => {
  initTheme("dark", false);
  let visible = false;
  const config = readConfig({ levels: { thinking: "minimal" } });
  const mount = mountInlineThinking(
    "minimal",
    name => toolLevel(config, name),
    () => th,
    () => false,
    () => false,
    4,
    () => visible,
  );
  t.after(() => mount.dispose());
  const component = new AssistantMessageComponent(response([thought]), true, getMarkdownTheme(), "");
  assert.deepEqual(plain(component), []);
  visible = true;
  component.setHideThinkingBlock(false);
  assert.match(plain(component).join("\n"), /THOUGHT-HEADLINE/);
  assert.doesNotMatch(plain(component).join("\n"), /THOUGHT-DETAIL/);
});

test("thinking visibility hides live thoughts but leaves tool previews, stats and stored thinking unchanged", () => {
  let visible = true;
  const config = readConfig({ levels: { thinking: "minimal" } });
  const store = createCallStore(name => toolLevel(config, name));
  const renderer = createCallRenderer(
    config,
    store.view,
    new Map(),
    () => 0,
    () => visible,
  );
  const idle = { elapsedMs: 0, tokens: 0, estimated: false };
  assert.match(stripTerminalSequences(renderer.drawWorkingRow(th, idle, [], 80, thought.thinking)), /THOUGHT-HEADLINE/);
  assert.match(stripTerminalSequences(renderer.drawWorkingRow(th, idle, [], 80, thought.thinking)), /THOUGHT-HEADLINE › THOUGHT-DETAIL/);
  visible = false;
  assert.doesNotMatch(stripTerminalSequences(renderer.drawWorkingRow(th, idle, [], 80, thought.thinking)), /THOUGHT/);

  const message = response([thought, { type: "toolCall", id: "shell", name: "bash", arguments: { command: "check-all" } }]);
  store.startRun();
  store.finishAssistant(message, false);
  store.observeRender(
    "bash",
    {
      toolCallId: "shell",
      args: { command: "check-all" },
      cwd: "/project",
      executionStarted: true,
      isPartial: true,
      isError: false,
      durationMs: undefined,
    },
    { content: [{ type: "text", text: "TOOL-PREVIEW" }], details: undefined },
  );
  const active = store.activeMinimalCalls();
  const stats = { elapsedMs: 1000, tokens: 23, estimated: false };
  const segment = store.view.getSegment("shell");
  const version = store.structureVersion();
  const hiddenStats = renderer.drawWorkingRow(th, stats, active, 80, thought.thinking);
  visible = true;
  assert.match(stripTerminalSequences(hiddenStats), /TOOL-PREVIEW/);
  assert.equal(renderer.drawWorkingRow(th, stats, active, 80, thought.thinking), hiddenStats);
  assert.equal(store.structureVersion(), version);
  assert.deepEqual(store.view.getSegment("shell"), segment);
  assert.equal(store.view.getThought("shell"), thought.thinking);
});
