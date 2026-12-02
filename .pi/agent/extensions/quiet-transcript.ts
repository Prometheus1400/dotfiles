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
//   skillInvocations: draw /skill:name messages as a quiet skill row (default true)
//   diffLines, writeLines: preview caps for edit and write blocks

import { AssistantMessageComponent, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, truncateToWidth, type TUI } from "@earendil-works/pi-tui";
import { getComposer } from "./composer/focus.ts";
import { inline } from "./lib/text.ts";
import { withTui } from "./lib/tui.ts";
import { collectToolPresentations, provideQuietTranscript, type ToolPresentation } from "./quiet-transcript/api.ts";
import { loadConfig, readConfig, toolLevel, TOOL_VIEWS, type ToolView } from "./quiet-transcript/config.ts";
import { mountSkillInvocation } from "./quiet-transcript/skill-mount.ts";
import { mountInlineThinking, mountUserShell, type ThinkingMount } from "./quiet-transcript/thinking-mount.ts";
import { createToolRows } from "./quiet-transcript/tool-rows.ts";
import { compactDelegateNotification } from "./quiet-transcript/delegate-notification.ts";
import { createWorkingIndicator } from "./quiet-transcript/working.ts";

type AssistantMessage = Parameters<AssistantMessageComponent["updateContent"]>[0];

const acpNudgeType = "acp-nudge";
const parseAcpNudge = (data: unknown) => {
  if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string") return;
  const [summary, tier, range] = inline(data.text)
    .replace(/^\[ACP nudge\]\s*/, "")
    .split(" · ");
  if (summary) return { summary, tier, range, emergency: summary.startsWith("EMERGENCY ") };
};

export default function (pi: ExtensionAPI) {
  let config = readConfig(undefined);
  const levelOf = (name: string) => toolLevel(config, name);
  let thinkingUI: ThinkingMount | undefined;
  let presentations: ReadonlyMap<string, ToolPresentation> = new Map();
  // One set of rows for the main transcript: on /reload Pi rebuilds the chat before session_start, so rows it builds
  // must keep reading the store that session_start restores.
  const rows = createToolRows({
    config,
    presentations,
    levelOf,
    inlineThinking: () => !!thinkingUI,
    onRender: () => {
      syncToolsExpanded();
      working.tick();
    },
  });
  const working = createWorkingIndicator({
    drawWorkingRow: (theme, stats, active, width) => rows.renderer.drawWorkingRow(theme, stats, active, width),
    activeCalls: () => rows.calls.activeMinimalCalls(),
    hasActiveCalls: () => rows.calls.hasActiveCalls(),
    requestRender: () => rows.requestRender(),
  });
  let ui: ExtensionContext["ui"] | undefined;

  let disposeUserShell: (() => void) | undefined;
  let disposeSkills: (() => void) | undefined;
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
      nextViewLabel: expanded => own.nextView(own.toolView(expanded)),
      cycleView(expanded) {
        const next = own.nextView(own.toolView(expanded));
        if (next !== "expanded") own.setHighlights(next === "highlights");
        return { expanded: next === "expanded", label: next };
      },
    };
  });
  pi.registerCommand("tool-view", {
    description: "Switch tool output: collapsed, highlights, expanded",
    getArgumentCompletions: prefix => TOOL_VIEWS.filter(view => view.startsWith(prefix)).map(view => ({ value: view, label: view })),
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const name = args.trim();
      const requested = TOOL_VIEWS.find(view => view === name);
      if (name && !requested) {
        ctx.ui.notify("Usage: /tool-view [collapsed|highlights|expanded]", "warning");
        return;
      }
      switchToolView(ctx.ui, requested);
    },
  });
  pi.registerEntryRenderer(acpNudgeType, (entry, { expanded }, th) => {
    const nudge = parseAcpNudge(entry.data);
    if (!nudge) return;
    const { summary, tier, range, emergency } = nudge;
    return {
      render: width => [
        truncateToWidth(
          [
            ` ${th.fg(emergency ? "warning" : "dim", "ACP")}`,
            th.fg(emergency ? "warning" : "dim", summary),
            tier && th.fg("dim", tier),
            expanded && range && th.fg("dim", range),
          ]
            .filter(Boolean)
            .join(th.fg("borderMuted", " · ")),
          width,
          "…",
        ),
      ],
      invalidate() {},
    };
  });
  pi.registerMarkdownTransformer(markdown => compactDelegateNotification(markdown) ?? markdown, { messageTypes: ["user"] });

  pi.on("session_start", (_event, ctx) => {
    config = loadConfig(pi, ctx);
    presentations = collectToolPresentations(pi.events);
    rows.configure(config, presentations);
    ui = ctx.hasUI ? ctx.ui : undefined;
    working.halt();
    working.bind(ui);
    expansionUi = ui;
    lastToolsExpanded = ui?.getToolsExpanded() ?? false;
    thinkingUI?.dispose();
    const thinkingLevel = levelOf("thinking");
    thinkingUI =
      ctx.mode === "tui" && thinkingLevel !== "native"
        ? mountInlineThinking(
            thinkingLevel,
            levelOf,
            () => ui?.theme,
            () => ui?.getToolsExpanded() ?? false,
            foldsBack,
            config.previewRows.thinking,
          )
        : undefined;
    ui?.setHiddenThinkingLabel(thinkingUI ? "" : undefined);
    disposeUserShell?.();
    disposeUserShell = ctx.mode === "tui" && levelOf("bash") !== "native" ? mountUserShell(() => ui?.theme) : undefined;
    disposeSkills?.();
    disposeSkills = ctx.mode === "tui" && config.skillInvocations ? mountSkillInvocation(() => ui?.theme) : undefined;
    offToolViewInput?.();
    offToolViewInput = undefined;
    tuiHandle = undefined;
    if (ctx.mode === "tui" && ui) {
      withTui(ctx, "quiet-transcript-redraw", tui => {
        tuiHandle = tui;
      });
      offToolViewInput = ui.onTerminalInput(data => {
        if (isKeyRelease(data) || !matchesKey(data, "ctrl+o") || !tuiHandle || !getComposer(tuiHandle)) return;
        switchToolView(ctx.ui);
        return { consume: true };
      });
    }
    viewStatus = undefined;
    syncViewStatus();
    restoreBranch(ctx);
  });
  pi.on("session_shutdown", () => {
    working.stop();
    thinkingUI?.dispose();
    thinkingUI = undefined;
    disposeUserShell?.();
    disposeUserShell = undefined;
    disposeSkills?.();
    disposeSkills = undefined;
    offToolViewInput?.();
    offToolViewInput = undefined;
    tuiHandle = undefined;
    ui?.setStatus("tool-view", undefined);
    viewStatus = undefined;
    ui = undefined;
  });
  pi.on("session_tree", (_event, ctx) => restoreBranch(ctx));
  pi.on("session_compact", (_event, ctx) => restoreBranch(ctx));

  pi.on("agent_start", event => {
    working.startRun();
    rows.observe(event);
  });
  pi.on("agent_settled", event => {
    rows.observe(event);
    thinkingUI?.fold();
    working.settleRun();
    rows.requestRender();
    // The run's rows just collapsed. A differential render leaves the editor where the taller
    // transcript ended, mid-screen; a full redraw puts the transcript end, and the editor, at the bottom.
    tuiHandle?.requestRender(true);
  });

  pi.on("message_start", event => {
    rows.observe(event);
    if (event.message.role === "assistant") {
      working.beginMessage();
      working.noteMessage(event.message);
    }
  });
  pi.on("message_update", event => {
    const { message } = event;
    if (message.role !== "assistant") return;
    rows.observe(event);
    // Use a snapshot of this response, not the sum of its stream updates.
    working.noteMessage(message);
  });
  pi.on("message_end", event => {
    const { message } = event;
    if (message.role !== "assistant") return;
    rows.observe(event);
    thinkingUI?.refresh();
    working.finishMessage(message);
  });

  pi.on("tool_execution_start", event => {
    if (event.parentToolCallId) return;
    rows.observe(event);
    working.tick();
  });
  pi.on("tool_execution_end", event => {
    if (rows.observe(event)) working.tick();
  });
}
