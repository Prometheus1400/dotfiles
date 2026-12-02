import { AssistantMessageComponent, BashExecutionComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type Container, sliceByColumn } from "@earendil-works/pi-tui";
import { drawInlineThinking, drawUserShell } from "./call-renderer.ts";
import { foldsThinkingWith, type Level, thinkingFoldTarget } from "./config.ts";

type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];

export type ThinkingMount = {
  readonly fold: () => void;
  readonly refresh: () => void;
  readonly dispose: () => void;
};

// Render thinking at its transcript position and fold at the configured boundary.
export const mountInlineThinking = (
  level: Exclude<Level, "native">,
  levelOf: (name: string) => Level,
  getTheme: () => Theme | undefined,
  getToolsExpanded: () => boolean,
  foldsBack: (message: AssistantMessage) => boolean,
  thinkingRows: number,
): ThinkingMount => {
  const proto: AssistantMessageComponent & { setExpanded?: (expanded: boolean) => void } = AssistantMessageComponent.prototype;
  const updateContent = proto.updateContent;
  const setExpanded = proto.setExpanded;
  const live = new Set<AssistantMessageComponent>();
  const standalone = new WeakSet<AssistantMessageComponent>();
  const visibility = new WeakMap<AssistantMessageComponent, boolean>();
  const syncVisibility = (component: AssistantMessageComponent) => {
    const hide = level !== "persistent" && !live.has(component) && !(standalone.has(component) && getToolsExpanded());
    if (visibility.get(component) === hide) return;
    // Pi rebuilds the message in the setter, so record visibility first.
    visibility.set(component, hide);
    component.setHideThinkingBlock(hide);
  };
  const expand = function (this: AssistantMessageComponent, expanded: boolean) {
    setExpanded?.call(this, expanded);
    if (standalone.has(this)) syncVisibility(this);
  };
  const labels = new WeakMap<AssistantMessageComponent, string>();
  // Thinking can start folding back into the tool row above once the call store commits the message.
  const thinkingMessages = new Map<AssistantMessageComponent, AssistantMessage>();
  const classify = (component: AssistantMessageComponent, message: AssistantMessage) => {
    const first = thinkingFoldTarget(message.content);
    const folds = foldsThinkingWith(levelOf, first?.name) || foldsBack(message);
    if (level !== "hidden" && level !== "persistent" && !folds) standalone.add(component);
    else standalone.delete(component);
  };
  const syncLabel = (component: AssistantMessageComponent) => {
    if (level === "hidden" || level === "persistent") return;
    const label = standalone.has(component) ? "▸ thinking" : "";
    // Components built outside Pi's transcript (the agents view) start with Pi's default "Thinking..." label.
    if (labels.get(component) === label) return;
    // The setter re-renders the message, so record the label before calling it.
    labels.set(component, label);
    component.setHiddenThinkingLabel(label);
  };
  const streamingMessages = new WeakSet<AssistantMessageComponent>();
  const styled = new WeakSet<Component>();
  const update: typeof updateContent = function (this: AssistantMessageComponent, message, streaming) {
    if (streaming === true) streamingMessages.add(this);
    if (streaming === false) streamingMessages.delete(this);
    const hasThinking = message.content.some(block => block.type === "thinking" && block.thinking.trim());
    if (hasThinking) {
      thinkingMessages.set(this, message);
      classify(this, message);
      if (streaming && (level === "inline" || level === "inline-until-done")) live.add(this);
      if (level === "inline-until-done" && streaming === false) live.delete(this);
      syncVisibility(this);
    }
    updateContent.call(this, message, streaming);
    if (!hasThinking) return;
    // Pi's Markdown slots preserve the native transcript position and click handling.
    const { markdownSlots, outputPad } = this as unknown as {
      markdownSlots?: readonly { kind: string; markdown: Component }[];
      outputPad?: number;
    };
    for (const { kind, markdown } of markdownSlots ?? []) {
      if (kind !== "thinking" || styled.has(markdown)) continue;
      styled.add(markdown);
      const render = markdown.render.bind(markdown);
      markdown.render = width => {
        const th = getTheme();
        const pad = " ".repeat(outputPad ?? 1);
        if (!th || width <= pad.length + 2) return render(width);
        const lines = render(width - 2);
        if (!lines.length) return lines;
        return drawInlineThinking({ th, width, pad }, lines, streamingMessages.has(this), thinkingRows);
      };
    }
    syncLabel(this);
  };
  proto.updateContent = update;
  proto.setExpanded = expand;
  const fold = () => {
    for (const component of live) {
      live.delete(component);
      syncVisibility(component);
    }
  };
  return {
    fold,
    refresh() {
      for (const [component, message] of thinkingMessages) {
        classify(component, message);
        syncVisibility(component);
        syncLabel(component);
      }
    },
    dispose() {
      fold();
      thinkingMessages.clear();
      if (proto.updateContent === update) proto.updateContent = updateContent;
      if (proto.setExpanded === expand) {
        if (setExpanded) proto.setExpanded = setExpanded;
        else delete proto.setExpanded;
      }
    },
  };
};

const isShellBlank = (line: string | undefined): boolean => line !== undefined && line.replace(/\x1b\[[0-9;:]*m/g, "").trim() === "";

// User shell commands have their own transcript component, outside the tool renderer API.
export const mountUserShell = (getTheme: () => Theme | undefined): (() => void) => {
  const proto = BashExecutionComponent.prototype;
  const original = proto.render;
  const ownRender = Object.hasOwn(proto, "render");
  const render: typeof original = function (this: BashExecutionComponent, width) {
    const th = getTheme();
    const { colorKey, outputPad, contentContainer, loader } = this as unknown as {
      colorKey?: "bashMode" | "dim";
      outputPad?: number;
      contentContainer?: Container;
      loader?: Component;
    };
    if (
      !th ||
      (colorKey !== "bashMode" && colorKey !== "dim") ||
      outputPad === undefined ||
      !contentContainer?.children.length ||
      width < 2 * outputPad + 3
    ) {
      return original.call(this, width);
    }

    // Keep Pi's streaming, expansion, and status sections; only replace the frame and command row.
    const bodyWidth = width - 2;
    const rows = contentContainer.children.slice(1).flatMap(child => {
      const lines = child.render(bodyWidth);
      const start = isShellBlank(lines[0]) ? 1 : 0;
      let end = lines.length;
      while (end > start && isShellBlank(lines[end - 1])) end--;
      const inset = child === loader ? 1 : outputPad;
      return lines.slice(start, end).map(line => sliceByColumn(line, inset, bodyWidth - inset).trimEnd());
    });
    const d = { th, width, pad: " ".repeat(outputPad) };
    return drawUserShell(d, colorKey, this.getCommand(), rows);
  };
  proto.render = render;
  return () => {
    if (proto.render !== render) return;
    if (ownRender) proto.render = original;
    else Reflect.deleteProperty(proto, "render");
  };
};
