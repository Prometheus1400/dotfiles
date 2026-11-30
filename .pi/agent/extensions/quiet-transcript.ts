// Quiet tool rows. A segment is the run of tool calls between two pieces of visible content
// (assistant text or inline thinking, a user message, any other transcript entry). While the agent runs,
// consecutive `minimal` calls in a segment share a summary of the calls that have finished. `inline` calls (edit, write)
// show their diff, and the working row shows elapsed time, tokens, and the call in flight.
// Once the agent settles, foldable segments become compact or grouped summaries. Persistent calls
// keep their own blocks and separate the summaries on either side:
//   ▸ 󰏫 src/config.ts +2 -1 · 󰈙 2 󰍉  3 · 󰅖 1 failed · 14.2s
// Ctrl+O cycles through Collapsed, Highlights, and Expanded. Highlights opens short
// previews for failures and selected successful calls without unfolding their neighbors.
//
// Rows are drawn at frame time from a store fed by the tool rows' own render calls (status, args,
// results) and by message events (transcript order and the text between calls). Rows that another row
// draws for them render nothing, which pi's self shell turns into zero lines.
//
// Settings (`quietTranscript` in settings.json, all optional):
//   collapsedView: "compact" | "grouped" | "auto" (group when the compact summary would be clipped)
//   highlights: { [toolName]: boolean } (override success previews in Highlights)
//   lead: "icon" | "dot" | "icon+dot" | "bar"
//   levels: { [toolName]: "persistent" | "inline" | "inline-until-done" | "minimal" | "hidden" | "native" }
//   inline-until-done folds when the call finishes; persistent keeps its block; native keeps the tool's renderer.
//   levels.thinking uses the same modes; inline-until-done folds when the assistant message finishes.
//   levels.bash: "native" also keeps Pi's frame for user shell commands (! and !!).
//   skillReads: label SKILL.md reads as skill calls (display only; uses the read level)
//   diffLines, writeLines: preview caps for edit and write blocks

import {
  AssistantMessageComponent,
  BashExecutionComponent,
  estimateTokens,
  type ExtensionAPI,
  type ExtensionContext,
  type KeybindingHints,
  type Theme,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  Container,
  matchesKey,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TUI,
} from "@earendil-works/pi-tui";
import { getComposer } from "./composer/focus.ts";
import { renderAgentCompletion } from "./quiet-transcript/agent-completion.ts";
import { collectToolPresentations } from "./quiet-transcript/api.ts";
import { createCallRenderer, drawInlineThinking, drawUserShell } from "./quiet-transcript/call-renderer.ts";
import { createCallStore } from "./quiet-transcript/call-store.ts";
import { foldsThinkingWith, type Level, readConfig, toolLevel, TOOL_VIEWS, type ToolView } from "./quiet-transcript/config.ts";
import { compactDelegateNotification } from "./quiet-transcript/delegate-notification.ts";
import { type ProcessNotification, renderProcessNotification } from "./quiet-transcript/process-notification.ts";

// Render thinking at its transcript position and fold at the configured boundary.
const mountInlineThinking = (
  level: Exclude<Level, "native">,
  levelOf: (name: string) => Level,
  getTheme: () => Theme | undefined,
  getToolsExpanded: () => boolean,
) => {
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
  const streamingMessages = new WeakSet<AssistantMessageComponent>();
  const styled = new WeakSet<Component>();
  const update: typeof updateContent = function (this: AssistantMessageComponent, message, streaming) {
    if (streaming === true) streamingMessages.add(this);
    if (streaming === false) streamingMessages.delete(this);
    const hasThinking = message.content.some((block) => block.type === "thinking" && block.thinking.trim());
    if (hasThinking) {
      const first = message.content.find((block) => block.type === "toolCall");
      if (level !== "hidden" && level !== "persistent" && !foldsThinkingWith(levelOf, first?.name)) standalone.add(this);
      else standalone.delete(this);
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
      markdown.render = (width) => {
        const th = getTheme();
        const pad = " ".repeat(outputPad ?? 1);
        if (!th || width <= pad.length + 2) return render(width);
        const lines = render(width - 2);
        if (!lines.length) return lines;
        return drawInlineThinking({ th, width, pad }, lines, streamingMessages.has(this));
      };
    }
    if (level === "hidden" || level === "persistent") return;
    const label = standalone.has(this) ? "▸ thinking" : "";
    if (label !== (labels.get(this) ?? "")) {
      // The setter re-renders the message, so record the label before calling it.
      labels.set(this, label);
      this.setHiddenThinkingLabel(label);
    }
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
    dispose() {
      fold();
      if (proto.updateContent === update) proto.updateContent = updateContent;
      if (proto.setExpanded === expand) {
        if (setExpanded) proto.setExpanded = setExpanded;
        else delete proto.setExpanded;
      }
    },
  };
};

const isShellBlank = (line: string | undefined): boolean =>
  line !== undefined && line.replace(/\x1b\[[0-9;:]*m/g, "").trim() === "";

// User shell commands have their own transcript component, outside the tool renderer API.
const mountUserShell = (getTheme: () => Theme | undefined): (() => void) => {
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
    if (!th || (colorKey !== "bashMode" && colorKey !== "dim") || outputPad === undefined ||
        !contentContainer?.children.length || width < 2 * outputPad + 3) {
      return original.call(this, width);
    }

    // Keep Pi's streaming, expansion, and status sections; only replace the frame and command row.
    const bodyWidth = width - 2;
    const rows = contentContainer.children.slice(1).flatMap((child) => {
      const lines = child.render(bodyWidth);
      const start = isShellBlank(lines[0]) ? 1 : 0;
      let end = lines.length;
      while (end > start && isShellBlank(lines[end - 1])) end--;
      const inset = child === loader ? 1 : outputPad;
      return lines.slice(start, end).map((line) => sliceByColumn(line, inset, bodyWidth - inset).trimEnd());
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

const acpNudgeType = "acp-nudge";
const parseAcpNudge = (data: unknown) => {
  if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string") return;
  const [summary, tier, range] = stripTerminalSequences(data.text).replace(/\s+/g, " ").trim().replace(/^\[ACP nudge\]\s*/, "").split(" · ");
  if (summary) return { summary, tier, range, emergency: summary.startsWith("EMERGENCY ") };
};

export default function (pi: ExtensionAPI) {
  let config = readConfig(undefined);
  const levelOf = (name: string) => toolLevel(config, name);
  const calls = createCallStore(levelOf);
  let renderer = createCallRenderer(config, calls.view, new Map());
  let highlightMode = false;
  let requestRender: () => void = () => {};
  let keyText: KeybindingHints["keyText"] = () => "";
  const toolView = (expanded: boolean): ToolView => expanded ? "expanded" : highlightMode ? "highlights" : "collapsed";
  let ui: ExtensionContext["ui"] | undefined;
  let workingText: string | undefined;

  let timer: ReturnType<typeof setInterval> | undefined;
  let agentRunning = false;
  let runStartedAt = 0;
  let completedOutput = 0;
  let completedOutputEstimated = false;
  let liveOutput = 0;
  let liveOutputEstimated = false;

  const setLiveOutput = (message: Parameters<typeof estimateTokens>[0] & { role: "assistant" }): void => {
    const reported = message.usage.output;
    liveOutput = reported || estimateTokens(message);
    liveOutputEstimated = reported === 0 && liveOutput > 0;
  };

  // Change Pi's working text in place so nothing shifts while the tool is running.
  const syncWorking = (): void => {
    if (!ui) return;
    const next = agentRunning ? renderer.drawWorkingRow(ui.theme, {
      elapsedMs: Date.now() - runStartedAt,
      tokens: completedOutput + liveOutput,
      estimated: completedOutputEstimated || liveOutputEstimated,
    }, calls.activeMinimalCalls(), Math.max(10, (process.stdout.columns || 80) - 6)) : undefined;
    if (next === workingText) return;
    workingText = next;
    ui.setWorkingMessage(next);
  };

  const stopTimer = (): void => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };
  const startTimer = (): void => {
    if (timer) return;
    timer = setInterval(() => {
      if (!agentRunning) return stopTimer();
      syncWorking();
      if (calls.hasActiveCalls()) requestRender();
    }, 80);
  };
  const tick = (): void => {
    if (agentRunning) startTimer();
    syncWorking();
  };

  class Row implements Component {
    theme: Theme | undefined;
    expanded = false;
    pad = 1;
    readonly id: string;

    constructor(id: string) { this.id = id; }

    render(width: number): string[] {
      if (!this.theme) return [];
      return renderer.drawCall(this.id, { th: this.theme, width, pad: " ".repeat(this.pad), keyText }, toolView(this.expanded));
    }

    invalidate(): void {}
  }

  const empty = new Container();
  const renderersFor = (name: string): ToolRenderers => ({
    renderShell: "self",
    renderCall: (_args, theme, context) => {
      calls.observeRender(name, context);
      requestRender = context.invalidate;
      keyText = context.keyText;
      const row = context.lastComponent instanceof Row ? context.lastComponent : new Row(context.toolCallId);
      row.theme = theme;
      row.expanded = context.expanded;
      row.pad = context.outputPad;
      tick();
      return row;
    },
    renderResult: (result, _options, _theme, context) => {
      calls.observeRender(name, context, result);
      requestRender = context.invalidate;
      keyText = context.keyText;
      tick();
      return empty;
    },
  });

  let thinkingUI: ReturnType<typeof mountInlineThinking> | undefined;
  let disposeUserShell: (() => void) | undefined;
  let tuiHandle: TUI | undefined;
  let offToolViewInput: (() => void) | undefined;

  const restoreBranch = (ctx: ExtensionContext): void => calls.restoreBranch(ctx.sessionManager.getBranch());

  const switchToolView = (ui: ExtensionContext["ui"], requested?: ToolView) => {
    const expanded = ui.getToolsExpanded();
    const current = toolView(expanded);
    const next = requested ?? TOOL_VIEWS[(TOOL_VIEWS.indexOf(current) + 1) % TOOL_VIEWS.length]!;
    if (next === current) return;
    if (next !== "expanded") highlightMode = next === "highlights";
    if ((next === "expanded") !== expanded) ui.setToolsExpanded(next === "expanded");
    if (next === "highlights" || (next === "collapsed" && !expanded)) pi.events.emit("toast:show", `Tool output: ${next}`);
    tuiHandle?.requestRender(true);
  };

  pi.registerToolRenderer((toolName, next) => (levelOf(toolName) === "native" ? next() : renderersFor(toolName)));
  pi.registerCommand("tool-view", {
    description: "Switch tool output: collapsed, highlights, expanded",
    getArgumentCompletions: (prefix) => TOOL_VIEWS.filter((view) => view.startsWith(prefix))
      .map((view) => ({ value: view, label: view })),
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const name = args.trim();
      const requested = TOOL_VIEWS.find((view) => view === name);
      if (name && !requested) {
        ctx.ui.notify("Usage: /tool-view [collapsed|highlights|expanded]", "warning");
        return;
      }
      switchToolView(ctx.ui, requested);
    },
  });
  pi.registerMessageRenderer("agents-complete", renderAgentCompletion);
  pi.registerMessageRenderer<ProcessNotification>("ad-process:notification", renderProcessNotification);
  pi.registerEntryRenderer(acpNudgeType, (entry, { expanded }, th) => {
    const nudge = parseAcpNudge(entry.data);
    if (!nudge) return;
    const { summary, tier, range, emergency } = nudge;
    return {
      render: (width) => [truncateToWidth([
        ` ${th.fg(emergency ? "warning" : "dim", "ACP")}`,
        th.fg(emergency ? "warning" : "dim", summary),
        tier && th.fg("dim", tier),
        expanded && range && th.fg("dim", range),
      ].filter(Boolean).join(th.fg("borderMuted", " · ")), width, "…")],
      invalidate() {},
    };
  });
  pi.registerMarkdownTransformer((markdown) => compactDelegateNotification(markdown) ?? markdown, { messageTypes: ["user"] });

  pi.on("session_start", (_event, ctx) => {
    config = readConfig((pi.getSettings() as Record<string, unknown>).quietTranscript);
    highlightMode = false;
    renderer = createCallRenderer(config, calls.view, collectToolPresentations(pi.events));
    agentRunning = false;
    stopTimer();
    ui = ctx.hasUI ? ctx.ui : undefined;
    thinkingUI?.dispose();
    const thinkingLevel = levelOf("thinking");
    thinkingUI = ctx.mode === "tui" && thinkingLevel !== "native"
      ? mountInlineThinking(thinkingLevel, levelOf, () => ui?.theme, () => ui?.getToolsExpanded() ?? false)
      : undefined;
    ui?.setHiddenThinkingLabel(thinkingUI ? "" : undefined);
    disposeUserShell?.();
    disposeUserShell = ctx.mode === "tui" && levelOf("bash") !== "native"
      ? mountUserShell(() => ui?.theme)
      : undefined;
    offToolViewInput?.();
    offToolViewInput = undefined;
    tuiHandle = undefined;
    if (ctx.mode === "tui" && ui) {
      // A widget factory gives access to forced redraws without taking focus or drawing any rows.
      const probe = "quiet-transcript-redraw";
      ui.setWidget(probe, (tui) => {
        tuiHandle = tui;
        return { render: () => [], invalidate() {} };
      }, { placement: "belowEditor" });
      ui.setWidget(probe, undefined);
      offToolViewInput = ui.onTerminalInput((data) => {
        if (!matchesKey(data, "ctrl+o") || !tuiHandle || !getComposer(tuiHandle)) return;
        switchToolView(ctx.ui);
        return { consume: true };
      });
    }
    workingText = undefined;
    restoreBranch(ctx);
  });
  pi.on("session_shutdown", () => {
    agentRunning = false;
    stopTimer();
    thinkingUI?.dispose();
    thinkingUI = undefined;
    disposeUserShell?.();
    disposeUserShell = undefined;
    offToolViewInput?.();
    offToolViewInput = undefined;
    tuiHandle = undefined;
    ui = undefined;
  });
  pi.on("session_tree", (_event, ctx) => restoreBranch(ctx));
  pi.on("session_compact", (_event, ctx) => restoreBranch(ctx));

  pi.on("agent_start", () => {
    if (!agentRunning) {
      runStartedAt = Date.now();
      completedOutput = 0;
      completedOutputEstimated = false;
      liveOutput = 0;
      liveOutputEstimated = false;
    }
    agentRunning = true;
    startTimer();
    syncWorking();
    calls.startRun();
  });
  pi.on("agent_settled", () => {
    agentRunning = false;
    calls.settleRun();
    thinkingUI?.fold();
    stopTimer();
    syncWorking();
    requestRender();
    // The run's rows just collapsed. A differential render leaves the editor where the taller
    // transcript ended, mid-screen; a full redraw puts the transcript end, and the editor, at the bottom.
    tuiHandle?.requestRender(true);
  });

  const liveThinking = () => !!thinkingUI && agentRunning;
  pi.on("message_start", ({ message }) => {
    calls.startMessage(message, liveThinking());
    if (message.role === "assistant") setLiveOutput(message);
  });
  pi.on("message_update", ({ message }) => {
    if (message.role !== "assistant") return;
    calls.updateAssistant(message, liveThinking());
    // Use a snapshot of this response, not the sum of its stream updates.
    setLiveOutput(message);
    syncWorking();
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    calls.finishAssistant(message, liveThinking());
    if (agentRunning) {
      const hasUsage = message.usage.output > 0 || message.usage.totalTokens > 0;
      const output = hasUsage ? message.usage.output : estimateTokens(message);
      completedOutput += output;
      completedOutputEstimated ||= !hasUsage && output > 0;
    }
    liveOutput = 0;
    liveOutputEstimated = false;
    syncWorking();
  });

  pi.on("tool_execution_start", (event) => {
    if (event.parentToolCallId) return;
    calls.startExecution(event.toolCallId);
    syncWorking();
  });
  pi.on("tool_execution_end", (event) => {
    if (event.parentToolCallId) return;
    if (calls.finishExecution(event.toolCallId, event.isError, event.durationMs)) syncWorking();
  });
}
