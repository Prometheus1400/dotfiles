import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme, ToolRenderResultOptions } from "@earendil-works/pi-coding-agent";
import { createToolRows } from "../../quiet-transcript/tool-rows.ts";
import { readConfig, toolLevel } from "../../quiet-transcript/config.ts";
import { publishToolPresentation, type ToolPresentation } from "../../quiet-transcript/api.ts";
import { sharedEvents } from "../../../../tests/fake-pi.ts";
import extension from "../index.ts";
import { formattedScript } from "../format.ts";

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;
const code = "const value = 1";

const setup = () => {
  const events = sharedEvents();
  extension({ events, on: () => () => {} } as unknown as Parameters<typeof extension>[0]);
  const presentations = new Map<string, ToolPresentation>();
  events.emit("quiet-transcript:v1:tool-presentations", (name: string, presentation: ToolPresentation) =>
    presentations.set(name, presentation),
  );
  const config = readConfig({});
  const rows = createToolRows({
    config,
    presentations,
    levelOf: name => toolLevel(config, name),
    thinkingVisible: () => true,
    inlineThinking: () => false,
  });
  const renderers = rows.renderersFor("codemode");
  assert.ok(renderers);
  const context = {
    toolCallId: "call-1",
    args: { code },
    cwd: "/project",
    expanded: true,
    outputPad: 1,
    isPartial: false,
    isError: false,
    executionStarted: true,
    argsComplete: true,
    showImages: false,
    durationMs: 1,
    lastComponent: undefined,
    state: {},
    invalidate() {},
    keyText: () => "",
  };
  const options: ToolRenderResultOptions = { expanded: true, isPartial: false };
  const renderContext = context as unknown as Parameters<NonNullable<(typeof renderers)["renderCall"]>>[2];
  const row = () => {
    renderers.renderResult?.({ content: [{ type: "text", text: "ok" }], details: undefined }, options, theme, renderContext);
    const component = renderers.renderCall?.(context.args, theme, renderContext);
    assert.ok(component);
    return component;
  };
  return { render: () => row().render(100).join("\n") };
};

test("a settled frame redraws once the script is formatted", async () => {
  const { render } = setup();
  const before = render();
  assert.match(before, /const value = 1/);
  assert.equal(formattedScript(code), undefined);

  const cached = render();
  assert.equal(cached, before);

  const deadline = Date.now() + 5_000;
  while (formattedScript(code) === undefined && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  const formatted = formattedScript(code);
  assert.ok(formatted && formatted !== code);

  const after = render();
  assert.notEqual(after, before);
  assert.match(after, /const value = 1/);
});
