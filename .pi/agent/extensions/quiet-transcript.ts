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
//   inline stays open until the run settles. inline-until-done keeps running calls and the latest inlineKeep calls
//   open until the run settles. persistent keeps its block; native keeps the tool's renderer.
//   inlineKeep: recent inline-until-done calls kept open during a run (default 3)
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
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Container,
  isKeyRelease,
  matchesKey,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  type TUI,
} from "@earendil-works/pi-tui";
import { getComposer } from "./composer/focus.ts";
import { renderAgentCompletion } from "./quiet-transcript/agent-completion.ts";
import { collectToolPresentations, provideQuietTranscript, type ToolPresentation } from "./quiet-transcript/api.ts";
import { drawInlineThinking, drawUserShell } from "./quiet-transcript/call-renderer.ts";
import {
  foldsThinkingWith,
  type Level,
  readConfig,
  thinkingFoldTarget,
  toolLevel,
  TOOL_VIEWS,
  type ToolView,
} from "./quiet-transcript/config.ts";
import { createToolRows } from "./quiet-transcript/tool-rows.ts";
import { compactDelegateNotification } from "./quiet-transcript/delegate-notification.ts";
import { type ProcessNotification, renderProcessNotification } from "./quiet-transcript/process-notification.ts";

type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];

// Render thinking at its transcript position and fold at the configured boundary.
const mountInlineThinking = (
  level: Exclude<Level, "native">,
  levelOf: (name: string) => Level,
  getTheme: () => Theme | undefined,
  getToolsExpanded: () => boolean,
  foldsBack: (message: AssistantMessage) => boolean,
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
    const hasThinking = message.content.some((block) => block.type === "thinking" && block.thinking.trim());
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
      markdown.render = (width) => {
        const th = getTheme();
        const pad = " ".repeat(outputPad ?? 1);
        if (!th || width <= pad.length + 2) return render(width);
        const lines = render(width - 2);
        if (!lines.length) return lines;
        return drawInlineThinking({ th, width, pad }, lines, streamingMessages.has(this));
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
  let thinkingUI: ReturnType<typeof mountInlineThinking> | undefined;
  let presentations: ReadonlyMap<string, ToolPresentation> = new Map();
  // One set of rows for the main transcript: on /reload Pi rebuilds the chat before session_start, so rows it builds
  // must keep reading the store that session_start restores.
  const rows = createToolRows({ config, presentations, levelOf, inlineThinking: () => !!thinkingUI, onRender: () => {
    syncToolsExpanded();
    tick();
  } });
  let ui: ExtensionContext["ui"] | undefined;
  let workingText: string | undefined;

  let timer: ReturnType<typeof setInterval> | undefined;
  let agentRunning = false;
  let runStartedAt = 0;
  let completedOutput = 0;
  let completedOutputEstimated = false;
  let liveOutput = 0;
  let liveOutputEstimated = false;

  // Estimating walks the whole response, so a stream without reported usage re-estimates at most every 100ms.
  let estimatedAt = Number.NEGATIVE_INFINITY;
  const setLiveOutput = (message: Parameters<typeof estimateTokens>[0] & { role: "assistant" }): void => {
    const reported = message.usage.output;
    if (reported) {
      liveOutput = reported;
      liveOutputEstimated = false;
      return;
    }
    const now = performance.now();
    if (now - estimatedAt < 100) return;
    estimatedAt = now;
    liveOutput = estimateTokens(message);
    liveOutputEstimated = liveOutput > 0;
  };

  // Change Pi's working text in place so nothing shifts while the tool is running.
  const syncWorking = (): void => {
    if (!ui) return;
    const next = agentRunning ? rows.renderer.drawWorkingRow(ui.theme, {
      elapsedMs: Date.now() - runStartedAt,
      tokens: completedOutput + liveOutput,
      estimated: completedOutputEstimated || liveOutputEstimated,
    }, rows.calls.activeMinimalCalls(), Math.max(10, (process.stdout.columns || 80) - 6)) : undefined;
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
      if (rows.calls.hasActiveCalls()) rows.requestRender();
    }, 80);
  };
  const tick = (): void => {
    if (agentRunning) startTimer();
    syncWorking();
  };

  let disposeUserShell: (() => void) | undefined;
  let tuiHandle: TUI | undefined;
  let offToolViewInput: (() => void) | undefined;

  // Agent transcript views keep their own call stores; a message's thinking folds by the store that committed it.
  const viewStores = new Set<WeakRef<typeof rows.calls>>();
  const foldsBack = (message: AssistantMessage): boolean => {
    for (const ref of viewStores) {
      const store = ref.deref();
      if (!store) viewStores.delete(ref);
      else if (store.hasCommitted(message)) return store.foldsBack(message);
    }
    return rows.calls.foldsBack(message);
  };

  const restoreBranch = (ctx: ExtensionContext): void => {
    rows.calls.restoreBranch(ctx.sessionManager.getBranch());
    thinkingUI?.refresh();
  };

  // Pi also toggles expansion on its own (app.tools.expand outside the composer). Leaving Expanded that way lands on
  // Collapsed, matching Pi's own collapsed state.
  let expansionUi: ExtensionContext["ui"] | undefined;
  let lastToolsExpanded = false;
  // The footer shows the current view, so it stays visible between toggles.
  let viewStatus: string | undefined;
  const syncViewStatus = (): void => {
    if (!ui) return;
    const view = rows.toolView(ui.getToolsExpanded());
    const next = ui.theme.fg(view === "collapsed" ? "dim" : "accent", `tools ${view}`);
    if (next === viewStatus) return;
    viewStatus = next;
    ui.setStatus("tool-view", next);
  };
  const syncToolsExpanded = (): void => {
    const expanded = expansionUi?.getToolsExpanded() ?? false;
    if (lastToolsExpanded && !expanded) rows.setHighlights(false);
    lastToolsExpanded = expanded;
    syncViewStatus();
  };

  const switchToolView = (ui: ExtensionContext["ui"], requested?: ToolView) => {
    expansionUi = ui;
    const expanded = ui.getToolsExpanded();
    const current = rows.toolView(expanded);
    const next = requested ?? rows.nextView(current);
    if (next === current) return;
    if (next !== "expanded") rows.setHighlights(next === "highlights");
    if ((next === "expanded") !== expanded) ui.setToolsExpanded(next === "expanded");
    lastToolsExpanded = next === "expanded";
    syncViewStatus();
    tuiHandle?.requestRender(true);
  };

  pi.registerToolRenderer((toolName, next) => rows.renderersFor(toolName) ?? next());
  // Other transcripts (an agent's, in its inspector) get their own rows with the same settings.
  provideQuietTranscript(pi.events, () => {
    const own = createToolRows({ config, presentations, levelOf, inlineThinking: () => !!thinkingUI });
    viewStores.add(new WeakRef(own.calls));
    return {
      renderersFor: own.renderersFor,
      restore(messages) {
        own.restore(messages);
        thinkingUI?.refresh();
      },
      observe(event) {
        own.observe(event);
        if (event.type === "message_end") thinkingUI?.refresh();
      },
      nextViewLabel: (expanded) => own.nextView(own.toolView(expanded)),
      cycleView(expanded) {
        const next = own.nextView(own.toolView(expanded));
        if (next !== "expanded") own.setHighlights(next === "highlights");
        return { expanded: next === "expanded", label: next };
      },
    };
  });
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
    presentations = collectToolPresentations(pi.events);
    rows.configure(config, presentations);
    agentRunning = false;
    stopTimer();
    ui = ctx.hasUI ? ctx.ui : undefined;
    expansionUi = ui;
    lastToolsExpanded = ui?.getToolsExpanded() ?? false;
    thinkingUI?.dispose();
    const thinkingLevel = levelOf("thinking");
    thinkingUI = ctx.mode === "tui" && thinkingLevel !== "native"
      ? mountInlineThinking(
        thinkingLevel,
        levelOf,
        () => ui?.theme,
        () => ui?.getToolsExpanded() ?? false,
        foldsBack,
      )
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
        if (isKeyRelease(data) || !matchesKey(data, "ctrl+o") || !tuiHandle || !getComposer(tuiHandle)) return;
        switchToolView(ctx.ui);
        return { consume: true };
      });
    }
    workingText = undefined;
    viewStatus = undefined;
    syncViewStatus();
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
    ui?.setStatus("tool-view", undefined);
    viewStatus = undefined;
    ui = undefined;
  });
  pi.on("session_tree", (_event, ctx) => restoreBranch(ctx));
  pi.on("session_compact", (_event, ctx) => restoreBranch(ctx));

  pi.on("agent_start", (event) => {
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
    rows.observe(event);
  });
  pi.on("agent_settled", (event) => {
    agentRunning = false;
    rows.observe(event);
    thinkingUI?.fold();
    stopTimer();
    syncWorking();
    rows.requestRender();
    // The run's rows just collapsed. A differential render leaves the editor where the taller
    // transcript ended, mid-screen; a full redraw puts the transcript end, and the editor, at the bottom.
    tuiHandle?.requestRender(true);
  });

  pi.on("message_start", (event) => {
    rows.observe(event);
    if (event.message.role === "assistant") {
      estimatedAt = Number.NEGATIVE_INFINITY;
      setLiveOutput(event.message);
    }
  });
  pi.on("message_update", (event) => {
    const { message } = event;
    if (message.role !== "assistant") return;
    rows.observe(event);
    // Use a snapshot of this response, not the sum of its stream updates.
    setLiveOutput(message);
    syncWorking();
  });
  pi.on("message_end", (event) => {
    const { message } = event;
    if (message.role !== "assistant") return;
    rows.observe(event);
    thinkingUI?.refresh();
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
    rows.observe(event);
    syncWorking();
  });
  pi.on("tool_execution_end", (event) => {
    if (rows.observe(event)) syncWorking();
  });
}
