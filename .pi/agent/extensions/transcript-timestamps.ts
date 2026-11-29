import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const entryType = "local-transcript-timestamp";
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Stamp = { timestamp: number; latencyMs?: number };
const hasText = (part: { type: string; text?: string }): boolean =>
  part.type === "text" && Boolean(part.text?.trim());

export default function (pi: ExtensionAPI) {
  const settingsPath = join(getAgentDir(), "transcript-timestamps.json");
  let showLatency = false;
  try {
    showLatency = JSON.parse(readFileSync(settingsPath, "utf8"))?.showLatency === true;
  } catch {}

  let pendingUser: number | undefined;
  let timing: Stamp | undefined;

  pi.registerCommand("stamp", {
    description: "Configure transcript timestamps: /stamp latency on|off",
    handler: async (args, ctx) => {
      const option = args.trim();
      if (option !== "latency on" && option !== "latency off") {
        ctx.ui.notify(`Response latency is ${showLatency ? "on" : "off"}. Use /stamp latency on|off.`, "info");
        return;
      }
      const enabled = option === "latency on";
      try {
        writeFileSync(settingsPath, JSON.stringify({ showLatency: enabled }) + "\n");
        showLatency = enabled;
        ctx.ui.notify(`Response latency ${enabled ? "enabled" : "disabled"}.`, "info");
      } catch (error) {
        ctx.ui.notify(`Could not save timestamp settings: ${error}`, "error");
      }
    },
  });

  pi.registerEntryRenderer<number | Stamp>(entryType, (entry, _options, theme) => {
    const stamp: Stamp | undefined = typeof entry.data === "number" ? { timestamp: entry.data } : entry.data;
    if (typeof stamp?.timestamp !== "number" || !Number.isFinite(new Date(stamp.timestamp).getTime())) return;
    const clockLabel = clock.format(stamp.timestamp);
    const latency = stamp.latencyMs;
    const detail = typeof latency === "number" && Number.isFinite(latency) && latency >= 0
      ? ` · ${(latency / 1000).toFixed(2)}s`
      : "";
    return {
      render(width) {
        const label = showLatency && clockLabel.length + detail.length <= width ? clockLabel + detail : clockLabel;
        return width < label.length ? [] : [" ".repeat(width - label.length) + theme.fg("dim", label)];
      },
      invalidate() {},
    };
  });

  const flushUser = (): void => {
    if (pendingUser === undefined) return;
    pi.appendEntry(entryType, pendingUser);
    pendingUser = undefined;
  };

  pi.on("session_start", () => {
    pendingUser = undefined;
    timing = undefined;
  });
  // Pi persists the user message after message_end. Append its stamp at the next boundary.
  pi.on("message_end", ({ message }, ctx) => {
    if (ctx.mode !== "tui" || message.role !== "user") return;
    const content = message.content;
    const hasContent = typeof content === "string"
      ? content.trim().length > 0
      : content.some((part) => part.type === "image" || hasText(part));
    if (hasContent) pendingUser = message.timestamp;
  });
  pi.on("message_start", ({ message }, ctx) => {
    flushUser();
    if (ctx.mode === "tui" && message.role === "assistant") timing = { timestamp: message.timestamp };
  });
  pi.on("message_update", ({ message }) => {
    if (message.role !== "assistant" || !timing || timing.timestamp !== message.timestamp ||
        timing.latencyMs !== undefined || !message.content.some(hasText)) return;
    timing.latencyMs = Math.max(0, Date.now() - timing.timestamp);
  });
  pi.on("agent_end", () => {
    flushUser();
    timing = undefined;
  });
  pi.on("turn_end", ({ message }, ctx) => {
    if (ctx.mode !== "tui" || message.role !== "assistant") return;
    if (message.content.some(hasText)) {
      pi.appendEntry(entryType, timing?.timestamp === message.timestamp ? timing : { timestamp: message.timestamp });
    }
    timing = undefined;
  });
}
