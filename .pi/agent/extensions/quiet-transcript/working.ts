import { estimateTokens, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { startTicker } from "../lib/tui.ts";
import type { Call } from "./call-store.ts";

type UsageMessage = Parameters<typeof estimateTokens>[0] & { role: "assistant" };

type RunStats = { readonly elapsedMs: number; readonly tokens: number; readonly estimated: boolean };

type WorkingSource = {
  readonly drawWorkingRow: (theme: Theme, stats: RunStats, active: readonly Call[], width: number) => string;
  readonly activeCalls: () => readonly Call[];
  readonly drawLiveRows: (theme: Theme, active: readonly Call[], thinking: string, width: number) => readonly string[];
  readonly showsThinking: () => boolean;
  readonly hasActiveCalls: () => boolean;
  readonly requestRender: () => void;
};

type WorkingUi = Pick<ExtensionContext["ui"], "theme" | "setWidget" | "setWorkingVisible">;
const WIDGET = "quiet-transcript-live";

// Elapsed time, output tokens, and transient detail in a widget above the composer.
export const createWorkingIndicator = (source: WorkingSource) => {
  let ui: WorkingUi | undefined;
  let workingText: string | undefined;
  let thinking = "";
  let stopTicker: (() => void) | undefined;
  let agentRunning = false;
  let runStartedAt = 0;
  let completedOutput = 0;
  let completedOutputEstimated = false;
  let liveOutput = 0;
  let liveOutputEstimated = false;

  // Estimating walks the whole response, so a stream without reported usage re-estimates at most every 100ms.
  let estimatedAt = Number.NEGATIVE_INFINITY;
  const setLiveOutput = (message: UsageMessage): void => {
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

  const sync = (): void => {
    if (!ui) return;
    const width = Math.max(10, (process.stdout.columns || 80) - 2);
    const active = source.activeCalls();
    const rows = agentRunning ? [" " + source.drawWorkingRow(
          ui.theme,
          {
            elapsedMs: Date.now() - runStartedAt,
            tokens: completedOutput + liveOutput,
            estimated: completedOutputEstimated || liveOutputEstimated,
          },
          active,
          width - 1,
        ), ...source.drawLiveRows(ui.theme, active, source.showsThinking() ? thinking : "", width)] : undefined;
    const next = rows?.join("\n");
    if (next === workingText) return;
    workingText = next;
    ui.setWidget(WIDGET, rows, { placement: "aboveEditor" });
  };

  const stopTimer = (): void => {
    stopTicker?.();
    stopTicker = undefined;
  };
  const startTimer = (): void => {
    stopTicker ??= startTicker(80, () => {
      if (!agentRunning) return stopTimer();
      sync();
      if (source.hasActiveCalls()) source.requestRender();
    });
  };

  return {
    bind(next: WorkingUi | undefined) {
      ui = next;
      workingText = undefined;
      ui?.setWorkingVisible(false);
    },
    /** A frame rendered while a run is active; starts the elapsed-time tick. */
    tick() {
      if (agentRunning) startTimer();
      sync();
    },
    startRun() {
      if (!agentRunning) {
        runStartedAt = Date.now();
        thinking = "";
        completedOutput = 0;
        completedOutputEstimated = false;
        liveOutput = 0;
        liveOutputEstimated = false;
      }
      agentRunning = true;
      startTimer();
      sync();
    },
    settleRun() {
      agentRunning = false;
      stopTimer();
      sync();
    },
    /** Stop the tick without touching the working message, as when a session starts over. */
    halt() {
      agentRunning = false;
      thinking = "";
      stopTimer();
      sync();
    },
    beginMessage() {
      thinking = "";
      estimatedAt = Number.NEGATIVE_INFINITY;
    },
    noteMessage(message: UsageMessage) {
      thinking = message.content.some(b => b.type === "text" && b.text.trim() || b.type === "toolCall") ? "" :
        message.content.filter(b => b.type === "thinking").map(b => b.thinking).join("\n\n");
      setLiveOutput(message);
      sync();
    },
    finishMessage(message: UsageMessage) {
      if (agentRunning) {
        const hasUsage = message.usage.output > 0 || message.usage.totalTokens > 0;
        const output = hasUsage ? message.usage.output : estimateTokens(message);
        completedOutput += output;
        completedOutputEstimated ||= !hasUsage && output > 0;
      }
      liveOutput = 0;
      liveOutputEstimated = false;
      thinking = "";
      sync();
    },
    stop() {
      agentRunning = false;
      stopTimer();
      workingText = undefined;
      ui?.setWidget(WIDGET, undefined);
      ui?.setWorkingVisible(true);
      ui = undefined;
    },
  };
};
