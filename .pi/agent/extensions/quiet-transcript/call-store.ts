import { foldsThinkingWith, type Level, thinkingFoldTarget } from "./config.ts";

export type Status = "pending" | "running" | "ok" | "fail";

type CallRecord = {
  readonly id: string;
  name: string;
  args: Readonly<Record<string, unknown>>;
  status: Status;
  cwd: string;
  startedAt?: number;
  durationMs?: number;
  output: string;
  details?: unknown;
};

export type Call = Readonly<CallRecord>;
export const isActive = (call: Call): boolean => call.status === "running" || call.status === "pending";

export type CallView = {
  readonly getCall: (id: string) => Call | undefined;
  readonly getThought: (id: string) => string | undefined;
  readonly getSegment: (id: string) => { readonly ids: readonly string[]; readonly live: boolean } | undefined;
};

type RenderObservation = {
  readonly args: unknown;
  readonly toolCallId: string;
  readonly cwd: string;
  readonly executionStarted: boolean;
  readonly isPartial: boolean;
  readonly isError: boolean;
  readonly durationMs: number | undefined;
};

const textOf = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .filter((b): b is { type: "text"; text: string } => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n")
    : "";

type MessageLike = { role?: string; content?: unknown };
type BranchEntry = { type: string; message?: MessageLike };
type Block = { type?: string; text?: string; thinking?: string; id?: string; name?: string };
type Item = { readonly t: "break" } | { readonly t: "call"; readonly id: string; readonly name: string };
type Segment = { readonly ids: readonly string[]; readonly index: number };

const BREAK: Item = { t: "break" };
const LIVE_THINKING_BREAK: Item = { t: "break" };

// Renderer observations hydrate call records; messages establish their position in the transcript.
export const createCallStore = (levelOf: (name: string) => Level, now = Date.now) => {
  const calls = new Map<string, CallRecord>();
  const thoughts = new Map<string, string>();
  let committed: Item[] = [];
  let streaming: Item[] = [];
  let segmentOf = new Map<string, Segment>();
  let segmentCount = 0;
  let signature: string | undefined;
  // Segments at or after this index belong to the run in progress and are not folded yet.
  let liveFrom = Number.POSITIVE_INFINITY;

  const observeRender = (name: string, ctx: RenderObservation, result?: { content: unknown; details: unknown }): void => {
    let call = calls.get(ctx.toolCallId);
    if (!call) {
      call = { id: ctx.toolCallId, name, args: {}, status: "pending", cwd: ctx.cwd, output: "" };
      calls.set(call.id, call);
    }
    call.name = name;
    if (ctx.args && typeof ctx.args === "object") call.args = ctx.args as Record<string, unknown>;
    if (result) {
      call.output = textOf(result.content);
      call.details = result.details;
    }
    if (result !== undefined && !ctx.isPartial) {
      call.status = ctx.isError ? "fail" : "ok";
      call.durationMs = ctx.durationMs ?? call.durationMs;
    } else if (ctx.executionStarted) {
      if (isActive(call)) call.status = "running";
      call.startedAt ??= now();
    }
  };

  // Thinking folds into the summary of its first tool call when that call is foldable and no reply text precedes it.
  const noteThought = (message: MessageLike): void => {
    const level = levelOf("thinking");
    if (level === "hidden" || level === "native" || level === "persistent") return;
    if (message.role !== "assistant" || !Array.isArray(message.content)) return;
    const blocks = message.content as Block[];
    const first = thinkingFoldTarget(blocks);
    if (!first?.id || !foldsThinkingWith(levelOf, first.name)) return;
    const text = blocks.flatMap((b) => b.type === "thinking" && b.thinking?.trim() ? [b.thinking.trim()] : []).join("\n\n");
    if (text) thoughts.set(first.id, text);
  };

  const itemsOfMessage = (message: MessageLike, liveThinking = false): Item[] => {
    if (message.role === "toolResult") return [];
    if (message.role !== "assistant") return [BREAK];
    if (!Array.isArray(message.content)) return [];
    const level = levelOf("thinking");
    const thoughtBoundary = level === "persistent" ? BREAK :
      liveThinking && (level === "inline" || level === "inline-until-done") ? LIVE_THINKING_BREAK : undefined;
    const out: Item[] = [];
    for (const b of message.content as Block[]) {
      if (b.type === "text" && b.text?.trim()) out.push(BREAK);
      else if (thoughtBoundary && b.type === "thinking" && b.thinking?.trim()) out.push(thoughtBoundary);
      else if (b.type === "toolCall" && b.id && b.name) out.push({ t: "call", id: b.id, name: b.name });
    }
    return out;
  };

  const rebuild = (): void => {
    const items = [...committed, ...streaming];
    const sig = items.map((i) => (i.t === "call" ? i.id : "|")).join(",");
    if (sig === signature) return;
    signature = sig;
    segmentOf = new Map();
    segmentCount = 0;
    let segment: { ids: string[]; index: number } | undefined;
    for (const item of items) {
      const level = item.t === "call" ? levelOf(item.name) : undefined;
      if (item.t === "break" || level === "native" || level === "persistent") {
        segment = undefined;
        continue;
      }
      segment ??= { ids: [], index: segmentCount++ };
      segment.ids.push(item.id);
      segmentOf.set(item.id, segment);
    }
  };

  const inLiveSegment = (id: string): boolean => {
    const segment = segmentOf.get(id);
    return !segment || segment.index >= liveFrom;
  };

  const view: CallView = {
    getCall: (id) => calls.get(id),
    getThought: (id) => thoughts.get(id),
    getSegment(id) {
      const segment = segmentOf.get(id);
      return segment && { ids: segment.ids, live: segment.index >= liveFrom };
    },
  };

  return {
    view,
    observeRender,
    hasActiveCalls: () => [...calls.values()].some(isActive),
    activeMinimalCalls: (): readonly Call[] =>
      [...calls.values()].filter((c) => isActive(c) && levelOf(c.name) === "minimal" && inLiveSegment(c.id)),
    startExecution(id: string) {
      const call = calls.get(id);
      if (call) call.startedAt ??= now();
    },
    finishExecution(id: string, isError: boolean, durationMs: number | undefined): boolean {
      const call = calls.get(id);
      if (!call) return false;
      call.status = isError ? "fail" : "ok";
      if (durationMs !== undefined) call.durationMs = durationMs;
      return true;
    },
    restoreBranch(entries: readonly BranchEntry[]) {
      thoughts.clear();
      committed = [];
      for (const entry of entries) {
        if (entry.type === "message" && entry.message) {
          committed.push(...itemsOfMessage(entry.message));
          noteThought(entry.message);
        } else if (entry.type === "custom_message" || entry.type === "compaction" || entry.type === "branch_summary") committed.push(BREAK);
      }
      streaming = [];
      signature = undefined;
      liveFrom = Number.POSITIVE_INFINITY;
      rebuild();
    },
    startRun() {
      rebuild();
      liveFrom = segmentCount;
    },
    settleRun() {
      liveFrom = Number.POSITIVE_INFINITY;
      for (const call of calls.values()) if (isActive(call)) call.status = "fail";
      committed = committed.filter((item) => item !== LIVE_THINKING_BREAK);
      streaming = [];
      rebuild();
    },
    startMessage(message: MessageLike, liveThinking: boolean) {
      if (message.role === "assistant") streaming = itemsOfMessage(message, liveThinking);
      else committed.push(...itemsOfMessage(message));
      rebuild();
    },
    updateAssistant(message: MessageLike, liveThinking: boolean) {
      streaming = itemsOfMessage(message, liveThinking);
      rebuild();
    },
    finishAssistant(message: MessageLike, liveThinking: boolean) {
      committed.push(...itemsOfMessage(message, liveThinking && levelOf("thinking") === "inline"));
      noteThought(message);
      streaming = [];
      rebuild();
    },
  };
};
