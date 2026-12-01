import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { cpus, freemem, loadavg, totalmem } from "node:os";
import { dockTrailing, dockTurnSummary } from "./composer-layout/roles.ts";

const key = "turn-usage";
const statsKey = "turn-usage-system";
const tokens = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const newTurn = () => ({ startedAt: performance.now(), input: 0, output: 0, cacheRead: 0 });

// ── system stats: a right-aligned readout that joins the summary row (or the working line) when it fits ──

const statsMetrics = ["cpu", "ram", "load"] as const;
type Metric = (typeof statsMetrics)[number];
type StatsConfig = { readonly enabled: boolean; readonly intervalMs: number; readonly show: readonly Metric[] };
type Cpu = { readonly busy: number; readonly total: number };
type Sample = { readonly cpu?: number; readonly ram?: { readonly used: number; readonly total: number }; readonly load: number };

// `turnUsage.systemStats` in settings.json: `false` hides it; an object sets `intervalSeconds` (default 2, at least 1)
// and `show` (any of "cpu", "ram", "load"; default cpu and ram, in the order given). On by default.
export function readStatsConfig(raw: unknown): StatsConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const show = Array.isArray(r.show) ? [...new Set(r.show.filter((m): m is Metric => statsMetrics.includes(m as Metric)))] : ["cpu", "ram"] as Metric[];
  const seconds = typeof r.intervalSeconds === "number" && Number.isFinite(r.intervalSeconds) ? Math.max(1, r.intervalSeconds) : 2;
  return { enabled: raw !== false, intervalMs: seconds * 1000, show };
}

// Cumulative CPU time: /proc/stat on Linux, Node's per-core counters elsewhere.
function readCpu(): Cpu {
  try {
    const [, ...fields] = readFileSync("/proc/stat", "utf8").split("\n", 1)[0]!.trim().split(/\s+/);
    const n = fields.map(Number);
    const total = n.slice(0, 8).reduce((a, b) => a + b, 0);
    return { busy: total - (n[3] ?? 0) - (n[4] ?? 0), total };
  } catch {
    const t = cpus().reduce((acc, c) => ({ idle: acc.idle + c.times.idle, all: acc.all + Object.values(c.times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
    return { busy: t.all - t.idle, total: t.all };
  }
}

// "Available" memory counts reclaimable cache as free, matching what `free` and htop call used.
function readRam(): { used: number; total: number } {
  try {
    const info = readFileSync("/proc/meminfo", "utf8");
    const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(info)?.[1]);
    const total = kb("MemTotal") * 1024, available = kb("MemAvailable") * 1024;
    if (total > 0 && available >= 0) return { used: total - available, total };
  } catch { /* fall through */ }
  return { used: totalmem() - freemem(), total: totalmem() };
}

const percent = (before: Cpu, now: Cpu) => now.total > before.total ? Math.round(100 * (now.busy - before.busy) / (now.total - before.total)) : undefined;
const gb = (bytes: number) => bytes / 2 ** 30 >= 10 ? Math.round(bytes / 2 ** 30) : +(bytes / 2 ** 30).toFixed(1);

// Longest first; the caller takes the first that fits.
function statsVariants(sample: Sample, show: readonly Metric[]): string[] {
  const parts = (detail: boolean) => show.flatMap(metric => {
    if (metric === "cpu") return sample.cpu === undefined ? [] : [`cpu ${sample.cpu}%`];
    if (metric === "load") return [`load ${sample.load.toFixed(1)}`];
    if (!sample.ram) return [];
    const pct = Math.round(100 * sample.ram.used / sample.ram.total);
    return [detail ? `ram ${pct}% (${gb(sample.ram.used)}/${gb(sample.ram.total)}G)` : `ram ${pct}%`];
  }).join(" · ");
  return [...new Set([parts(true), parts(false)])].filter(Boolean);
}

function showStats(pi: ExtensionAPI, ctx: ExtensionContext, running: () => boolean) {
  ctx.ui.setWidget(statsKey, undefined);
  if (ctx.mode !== "tui") return;
  const config = readStatsConfig(((pi.getSettings() as Record<string, unknown>).turnUsage as Record<string, unknown> | undefined)?.systemStats);
  if (!config.enabled || config.show.length === 0) return;
  ctx.ui.setWidget(statsKey, (tui, theme) => {
    let before = readCpu();
    let sample: Sample = { ram: readRam(), load: loadavg()[0]! };
    const timer = setInterval(() => {
      const now = readCpu();
      sample = { cpu: percent(before, now), ram: readRam(), load: loadavg()[0]! };
      before = now;
      tui.requestRender();
    }, config.intervalMs);
    timer.unref();
    return {
      [dockTrailing]: true as const,
      render(width) {
        if (running()) return [];
        const line = statsVariants(sample, config.show).find(v => visibleWidth(v) <= width);
        if (!line) return [];
        const hot = (sample.cpu ?? 0) >= 90 || (sample.ram ? sample.ram.used / sample.ram.total >= 0.9 : false);
        return [" ".repeat(width - visibleWidth(line)) + theme.fg(hot ? "warning" : "dim", truncateToWidth(line, width))];
      },
      invalidate() {},
      dispose() { clearInterval(timer); },
    };
  }, { placement: "aboveEditor" });
}

function showSummary(ctx: ExtensionContext, variants: string[] = []) {
  const entry = ctx.sessionManager.getBranch().findLast(e => e.type === "message" && e.message.role === "user");
  const at = entry?.type === "message" && entry.message.role === "user" ? entry.message.timestamp : undefined;
  if (at === undefined && !variants.length) return ctx.ui.setWidget(key, undefined);
  ctx.ui.setWidget(key, (tui, theme) => {
    const timer = setInterval(() => tui.requestRender(), 60_000);
    return {
      [dockTurnSummary]: true as const,
      render(width) {
        const m = Math.max(0, Math.floor((Date.now() - (at ?? 0)) / 60_000));
        const age = at === undefined ? "" : m < 1 ? "now" : m < 60 ? `${m}m ago`
          : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
        const line = variants.map(v => [v, age].filter(Boolean).join(" · ")).find(v => v.length <= width) ?? (age || variants.at(-1) || "");
        return [theme.fg("dim", truncateToWidth(line, width))];
      },
      invalidate() {},
      dispose() { clearInterval(timer); },
    };
  }, { placement: "aboveEditor" });
}

export default function (pi: ExtensionAPI) {
  let turn: ReturnType<typeof newTurn> | undefined;

  const restore = (_event: unknown, ctx: ExtensionContext) => {
    turn = undefined;
    if (ctx.mode === "tui") showSummary(ctx);
  };
  pi.on("session_start", (event, ctx) => { restore(event, ctx); showStats(pi, ctx, () => turn !== undefined); });
  pi.on("session_shutdown", (_event, ctx) => { if (ctx.mode === "tui") ctx.ui.setWidget(statsKey, undefined); });
  pi.on("session_tree", restore);

  pi.on("agent_start", (_event, ctx) => {
    if (ctx.mode !== "tui" || turn) return;
    turn = newTurn();
    ctx.ui.setWidget(key, undefined);
  });

  pi.on("message_end", ({ message }) => {
    if (!turn || message.role !== "assistant") return;
    const { input, output, cacheRead, cacheWrite } = message.usage;
    // Pi reports cached reads and writes separately from uncached input.
    turn.input += input + cacheRead + cacheWrite;
    turn.output += output;
    turn.cacheRead += cacheRead;
  });

  pi.on("agent_settled", ({ aborted }, ctx) => {
    const done = turn;
    turn = undefined;
    if (ctx.mode !== "tui") return;
    if (aborted || !done || done.input + done.output === 0) return showSummary(ctx);

    const cache = done.input > 0 ? ` · cache ${Math.round(100 * done.cacheRead / done.input)}%` : "";
    const counts = `${tokens.format(done.input)} in · ${tokens.format(done.output)} out`;
    const summary = counts + cache;
    const elapsed = ((performance.now() - done.startedAt) / 1000).toFixed(1);
    const full = `${summary} · ${elapsed}s`;
    showSummary(ctx, [full, summary, counts]);
  });
}
