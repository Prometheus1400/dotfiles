import type { KeybindingHints, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container } from "@earendil-works/pi-tui";
import type { ToolPresentation } from "./api.ts";
import { createCallRenderer } from "./call-renderer.ts";
import { createCallStore } from "./call-store.ts";
import { type Config, type Level, TOOL_VIEWS, type ToolView } from "./config.ts";

type Message = { role?: string; content?: unknown };
/** The session events that shape a transcript's tool rows. */
export type TranscriptEvent =
  | { type: "agent_start" | "agent_settled" }
  | { type: "message_start" | "message_update" | "message_end"; message: Message }
  | { type: "tool_execution_start"; toolCallId: string; parentToolCallId?: string }
  | { type: "tool_execution_end"; toolCallId: string; parentToolCallId?: string; isError: boolean; durationMs?: number }
  | { type: string };

/**
 * Quiet tool rows for one transcript: the call store fed by that transcript's events, and the renderers whose rows
 * read it. Each transcript (the main session, an agent's) needs its own so calls and segments never mix.
 */
export const createToolRows = (options: {
  config: Config;
  presentations: ReadonlyMap<string, ToolPresentation>;
  levelOf(name: string): Level;
  /** Whether inline thinking is mounted, so live thinking separates segments. */
  inlineThinking(): boolean;
  /** Called whenever a row renders, e.g. to keep a working indicator in sync. */
  onRender?(): void;
}) => {
  const { levelOf } = options;
  const calls = createCallStore(levelOf);
  let renderer = createCallRenderer(options.config, calls.view, options.presentations);
  let highlights = false;
  let running = false;
  let requestRender: () => void = () => {};
  let keyText: KeybindingHints["keyText"] = () => "";
  const toolView = (expanded: boolean): ToolView => expanded ? "expanded" : highlights ? "highlights" : "collapsed";
  const liveThinking = () => options.inlineThinking() && running;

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
  const quiet = (name: string): ToolRenderers => ({
    renderShell: "self",
    renderCall: (_args, theme, context) => {
      calls.observeRender(name, context);
      requestRender = context.invalidate;
      keyText = context.keyText;
      const row = context.lastComponent instanceof Row ? context.lastComponent : new Row(context.toolCallId);
      row.theme = theme;
      row.expanded = context.expanded;
      row.pad = context.outputPad;
      options.onRender?.();
      return row;
    },
    renderResult: (result, _options, _theme, context) => {
      calls.observeRender(name, context, result);
      requestRender = context.invalidate;
      keyText = context.keyText;
      options.onRender?.();
      return empty;
    },
  });

  return {
    calls,
    get renderer() { return renderer; },
    get running() { return running; },
    /** Quiet renderers for a tool, or undefined when the tool keeps its own renderer. */
    renderersFor: (name: string): ToolRenderers | undefined => levelOf(name) === "native" ? undefined : quiet(name),
    toolView,
    /** The view after `current` in the Ctrl+O cycle. */
    nextView: (current: ToolView): ToolView => TOOL_VIEWS[(TOOL_VIEWS.indexOf(current) + 1) % TOOL_VIEWS.length]!,
    /** Collapsed and Highlights share Pi's collapsed tool state; this picks between them. */
    setHighlights(value: boolean) { highlights = value; },
    requestRender: () => requestRender(),
    restore: (messages: readonly Message[]) => calls.restoreBranch(messages.map((message) => ({ type: "message", message }))),
    observe(event: TranscriptEvent) {
      switch (event.type) {
        case "agent_start":
          running = true;
          calls.startRun();
          break;
        case "agent_settled":
          running = false;
          calls.settleRun();
          break;
        case "message_start":
          if ("message" in event) calls.startMessage(event.message, liveThinking());
          break;
        case "message_update":
          if ("message" in event && event.message.role === "assistant") calls.updateAssistant(event.message, liveThinking());
          break;
        case "message_end":
          if ("message" in event && event.message.role === "assistant") calls.finishAssistant(event.message, liveThinking());
          break;
        case "tool_execution_start":
          if ("toolCallId" in event && !event.parentToolCallId) calls.startExecution(event.toolCallId);
          break;
        case "tool_execution_end":
          if ("isError" in event && !event.parentToolCallId) return calls.finishExecution(event.toolCallId, event.isError, event.durationMs);
          break;
      }
      return false;
    },
  };
};

export type ToolRows = ReturnType<typeof createToolRows>;
