import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { dockTurnSummary } from "./composer-layout/roles.ts";

const key = "turn-usage";
const tokens = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const newTurn = () => ({ startedAt: performance.now(), input: 0, output: 0, cacheRead: 0 });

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
        return [theme.fg("dim", truncateToWidth(line, width)), ""];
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
  pi.on("session_start", restore);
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
