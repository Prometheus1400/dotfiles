import { getAgentDir, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mountTranscriptStamps } from "./transcript-stamp/layout.ts";
import { showToast } from "./toast/api.ts";

const entryType = "local-transcript-timestamp";
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Stamp = { timestamp: number; latencyMs: number };
const hasText = (part: { type: string; text?: string }): boolean =>
  part.type === "text" && Boolean(part.text?.trim());

export default function (pi: ExtensionAPI) {
  const settingsPath = join(getAgentDir(), "transcript-timestamps.json");
  let settings = { showTimestamps: true, showLatency: false };
  try {
    const saved = JSON.parse(readFileSync(settingsPath, "utf8"));
    settings = { showTimestamps: saved?.showTimestamps !== false, showLatency: saved?.showLatency === true };
  } catch {}

  let timing: Stamp | undefined;
  let getTheme: (() => Theme) | undefined;
  const latencies = new Map<number, number>();

  pi.registerCommand("stamp", {
    description: "Configure transcript display: /stamp [timestamps|latency] [on|off]",
    getArgumentCompletions: prefix => ["timestamps on", "timestamps off", "latency on", "latency off"]
      .filter(option => option.startsWith(prefix.trimStart()))
      .map(option => ({ value: option, label: option })),
    handler: async (args, ctx) => {
      const option = /^(timestamps|latency)\s+(on|off)$/.exec(args.trim());
      if (!option) {
        ctx.ui.notify(`Timestamps ${settings.showTimestamps ? "on" : "off"} · response latency ${settings.showLatency ? "on" : "off"}. Use /stamp [timestamps|latency] [on|off].`, "info");
        return;
      }
      const enabled = option[2] === "on";
      const timestamps = option[1] === "timestamps";
      const next = { ...settings, [timestamps ? "showTimestamps" : "showLatency"]: enabled };
      try {
        writeFileSync(settingsPath, JSON.stringify(next) + "\n");
        settings = next;
        showToast(pi.events, { title: "Stamp", message: `${timestamps ? "Timestamps" : "Response latency"} ${enabled ? "on" : "off"}`, key: `stamp:${option[1]}` });
      } catch (error) {
        showToast(pi.events, { title: "Stamp", message: `Could not save timestamp settings: ${error}`, tone: "error", key: "stamp:error" });
      }
    },
  });

  const restore = (entries: { type: string; customType?: string; data?: unknown }[]) => {
    latencies.clear();
    for (const entry of entries) {
      if (entry.type !== "custom" || entry.customType !== entryType || typeof entry.data !== "object" || !entry.data) continue;
      const { timestamp, latencyMs } = entry.data as Partial<Stamp>;
      if (typeof timestamp === "number" && typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs >= 0) {
        latencies.set(timestamp, latencyMs);
      }
    }
  };
  // Pi can rebuild the transcript before binding session_start on reload and resume.
  const unmount = mountTranscriptStamps(() => getTheme?.(), (timestamp, width, assistant) => {
    if (!Number.isFinite(new Date(timestamp).getTime())) return "";
    const label = settings.showTimestamps ? clock.format(timestamp) : "";
    const latency = assistant && settings.showLatency ? latencies.get(timestamp) : undefined;
    const detail = latency === undefined ? "" : `${(latency / 1000).toFixed(2)}s`;
    const combined = [label, detail].filter(Boolean).join(" · ");
    return combined.length <= width ? combined : label;
  });
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return unmount();
    getTheme = () => ctx.ui.theme;
    restore(ctx.sessionManager.getBranch());
  });
  pi.on("session_tree", (_event, ctx) => restore(ctx.sessionManager.getBranch()));
  pi.on("session_shutdown", unmount);
  pi.on("message_start", ({ message }) => {
    if (message.role === "assistant") timing = undefined;
  });
  pi.on("message_update", ({ message }, ctx) => {
    if (ctx.mode !== "tui" || message.role !== "assistant" || timing || !message.content.some(hasText)) return;
    const { timestamp } = message;
    timing = { timestamp, latencyMs: Math.max(0, Date.now() - timestamp) };
    latencies.set(timestamp, timing.latencyMs);
  });
  pi.on("turn_end", ({ message }) => {
    if (message.role === "assistant" && timing?.timestamp === message.timestamp) pi.appendEntry(entryType, timing);
    timing = undefined;
  });
}
