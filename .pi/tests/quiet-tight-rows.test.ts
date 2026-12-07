import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type TUI } from "@earendil-works/pi-tui";
import { readConfig, toolLevel } from "../agent/extensions/quiet-transcript/config.ts";
import { createToolRows, mountTightRows } from "../agent/extensions/quiet-transcript/tool-rows.ts";

const assistant = (thinking: string, id: string) => ({
  role: "assistant",
  content: [
    { type: "thinking", thinking },
    { type: "toolCall", id, name: "read" },
  ],
});

test("a segment row directly under another drops Pi's blank row until Expanded", t => {
  initTheme("dark", false);
  const { render, handleMouse } = ToolExecutionComponent.prototype;
  const dispose = mountTightRows();
  t.after(() => {
    dispose();
    assert.equal(ToolExecutionComponent.prototype.render, render);
    assert.equal(ToolExecutionComponent.prototype.handleMouse, handleMouse);
  });
  const config = readConfig({ levels: { thinking: "minimal" } });
  const rows = createToolRows({
    config,
    presentations: new Map(),
    levelOf: name => toolLevel(config, name),
    thinkingVisible: () => true,
    inlineThinking: () => false,
  });
  rows.restore([assistant("**One**", "a"), assistant("**Two**", "b")]);
  const tui = { requestRender() {} } as unknown as TUI;
  const [first, second] = ["a", "b"].map(id => {
    const component = new ToolExecutionComponent(
      "read",
      id,
      { path: `${id}.txt` },
      { showImages: false },
      rows.renderersFor("read"),
      tui,
      "/project",
    );
    component.setArgsComplete();
    component.markExecutionStarted();
    component.updateResult({ content: [{ type: "text", text: "ok" }], isError: false }, false);
    return component;
  });
  const plain = (component: ToolExecutionComponent) => component.render(80).map(stripTerminalSequences);
  assert.equal(plain(first!)[0], "");
  assert.match(plain(first!)[1]!, /One/);
  assert.match(plain(second!)[0]!, /Two/);
  // Clicking the row's first line still reaches Pi's click-to-expand region.
  const click = {
    type: "click",
    button: "left",
    x: 2,
    y: 0,
    screenX: 2,
    screenY: 0,
    width: 80,
    height: 1,
    shift: false,
    alt: false,
    ctrl: false,
  };
  assert.equal(second!.handleMouse(click as Parameters<ToolExecutionComponent["handleMouse"]>[0])?.handled, true);
  assert.equal(plain(second!)[0], "");
});
