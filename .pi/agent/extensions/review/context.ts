import { randomBytes } from "node:crypto";
import type { ContextWithSystemEvent, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ContextRoutes } from "./server.ts";

type ContextMessage = ContextWithSystemEvent["messages"][number];
const previewCount = 60;
const previewLimit = 2400;
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
const timestamp = (value: string) => count(Date.parse(value));

function usage(value: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number } | undefined) {
  const input = count(value?.input),
    output = count(value?.output),
    read = count(value?.cacheRead),
    write = count(value?.cacheWrite);
  return { input, output, read, write, prompt: input === null || read === null || write === null ? null : input + read + write };
}

type Recorded = { id: string; at: number | null; order: number };
type Request = Recorded &
  ReturnType<typeof usage> & { provider: string; model: string; status: string; contextAfterEstimate: number | null };
type TimelineItem = Recorded &
  (
    | { kind: "turn"; requests: Request[] }
    | { kind: "model"; provider: string; model: string }
    | { kind: "compact"; tokensBefore: number | null }
    | { kind: "warm"; provider: string; model: string; usage: ReturnType<typeof usage> }
  );

export function buildTimeline(entries: readonly SessionEntry[]) {
  const items: TimelineItem[] = [];
  let turn: Extract<TimelineItem, { kind: "turn" }> | undefined;
  const start = (recorded: Recorded) => {
    turn = { kind: "turn", ...recorded, requests: [] };
    items.push(turn);
    return turn;
  };
  for (const [order, entry] of entries.entries()) {
    const base = { id: entry.id, at: timestamp(entry.timestamp), order };
    if (entry.type === "model_change") items.push({ kind: "model", ...base, provider: entry.provider, model: entry.modelId });
    else if (entry.type === "compaction") items.push({ kind: "compact", ...base, tokensBefore: count(entry.tokensBefore) });
    else if (entry.type === "usage" && entry.kind === "cache_warm")
      items.push({ kind: "warm", ...base, provider: entry.provider, model: entry.model, usage: usage(entry.usage) });
    else if (entry.type === "message") {
      const msg = entry.message;
      if (msg.role === "user") start(base);
      if (msg.role === "assistant") {
        const reported = usage(msg.usage);
        const status = msg.stopReason ?? "unknown";
        // Failed/cancelled streams may carry the SDK's zero-initialized counters.
        const measured =
          (status === "error" || status === "aborted") && !Object.values(reported).some(n => n && n > 0) ? usage(undefined) : reported;
        (turn ?? start(base)).requests.push({
          ...base,
          ...measured,
          provider: msg.provider,
          model: msg.model,
          status,
          contextAfterEstimate: measured.prompt === null || measured.output === null ? null : measured.prompt + measured.output,
        });
      }
    }
  }
  return { total: items.length, items: items.slice(-300) };
}

function estimateTokens(message: ContextMessage): number {
  let chars = 0;
  if ("content" in message) {
    if (typeof message.content === "string") chars += message.content.length;
    else if (Array.isArray(message.content))
      for (const block of message.content) {
        if (block.type === "text") chars += block.text.length;
        else if (block.type === "thinking") chars += block.thinking.length;
        else if (block.type === "toolCall") chars += block.name.length + JSON.stringify(block.arguments).length;
      }
  }
  if (message.role === "system") {
    for (const value of Object.values(message.sections ?? {})) chars += value?.length ?? 0;
    if (message.toolsAdded) chars += JSON.stringify(message.toolsAdded).length;
  }
  if (message.role === "bashExecution") chars += message.command.length + message.output.length;
  if (message.role === "compactionSummary" || message.role === "branchSummary") chars += message.summary.length;
  return Math.ceil(chars / 4);
}

function breakdown(messages: readonly ContextMessage[]) {
  const groups = new Map<string, { role: string; messages: number; tokens: number }>();
  for (const message of messages) {
    const stats = groups.get(message.role) ?? { role: message.role, messages: 0, tokens: 0 };
    stats.messages++;
    stats.tokens += estimateTokens(message);
    groups.set(message.role, stats);
  }
  return [...groups.values()];
}

function preview(message: ContextMessage) {
  let text = "";
  let truncated = false;
  const add = (value: string) => {
    if (!value) return;
    const remaining = previewLimit - text.length;
    const separator = text ? "\n" : "";
    if (separator.length + value.length > remaining) truncated = true;
    if (remaining > separator.length) text += separator + value.slice(0, remaining - separator.length);
  };
  if ("content" in message) {
    if (typeof message.content === "string") add(message.content);
    else if (Array.isArray(message.content))
      for (const block of message.content) {
        if (block.type === "text") add(block.text);
        else if (block.type === "image") add("[Image omitted]");
        else if (block.type === "toolCall") add(`[Tool call: ${block.name}]`);
        if (truncated) break;
      }
  }
  if (message.role === "bashExecution") add(message.output);
  if (message.role === "compactionSummary" || message.role === "branchSummary") add(message.summary);
  return { role: message.role, ...(message.role === "toolResult" ? { tool: message.toolName } : {}), text, truncated };
}

export function createContextView() {
  const grants = new Set<string>();
  let observed: { at: number; groups: ReturnType<typeof breakdown>; total: number; messages?: ReturnType<typeof preview>[] } | undefined;
  return {
    observe(messages: readonly ContextMessage[]) {
      observed = {
        at: Date.now(),
        groups: breakdown(messages),
        total: messages.length,
        ...(grants.size ? { messages: messages.slice(-previewCount).map(preview) } : {}),
      };
    },
    clearObservation() {
      observed = undefined;
    },
    reset() {
      observed = undefined;
      grants.clear();
    },
    routes(ctx: ExtensionContext): ContextRoutes {
      let history: ReturnType<typeof buildTimeline> | undefined;
      let lastEntry: SessionEntry | undefined;
      let previousLength = -1;
      return {
        usage() {
          const entries = ctx.sessionManager.getBranch();
          if (!history || lastEntry !== entries.at(-1) || previousLength !== entries.length) {
            history = buildTimeline(entries);
            lastEntry = entries.at(-1);
            previousLength = entries.length;
          }
          const current = ctx.getContextUsage();
          const model = ctx.model;
          return {
            workspace: ctx.cwd,
            model: model ? { name: model.name, provider: model.provider, id: model.id } : null,
            occupancy: current
              ? { tokens: count(current.tokens), window: count(current.contextWindow), percent: count(current.percent) }
              : null,
            breakdown: observed
              ? { source: "observed", at: observed.at, groups: observed.groups }
              : { source: "reconstructed", groups: breakdown(ctx.sessionManager.buildSessionProjection().messages) },
            timeline: history,
          };
        },
        enable() {
          if (grants.size >= 16) grants.delete(grants.values().next().value!);
          const grant = randomBytes(24).toString("hex");
          grants.add(grant);
          return grant;
        },
        disable(grant) {
          grants.delete(grant);
          if (!grants.size && observed) delete observed.messages;
        },
        inspect(grant) {
          if (!grants.has(grant)) return;
          if (observed?.messages) return { source: "observed", at: observed.at, total: observed.total, messages: observed.messages };
          const { messages } = ctx.sessionManager.buildSessionProjection();
          return { source: "reconstructed", total: messages.length, messages: messages.slice(-previewCount).map(preview) };
        },
      };
    },
  };
}
