// After each run, a dim summary row above the composer (tokens, cache, time, age) with the git readout beside it.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { dockTurnSummary } from "../composer-layout/roles.ts";
import { age } from "../lib/format.ts";
import { defaults, flag, group, ms, readSettings, section, type Config } from "../lib/settings.ts";
import { startTicker } from "../lib/tui.ts";
import { gitKey, showGit } from "./git.ts";
import { addUsage, startTurn, summaryVariants, type Turn } from "./usage.ts";

export const settings = section(
  "turnSummary",
  group({
    git: flag(true, "Show the git readout (branch position, ahead/behind, changes) on the summary row"),
    gitRefreshMs: ms(30_000, "How often the git readout rereads the repository between runs", 1000),
    ageRefreshMs: ms(60_000, 'How often the "3m ago" age redraws', 1000),
  }),
);

type Settings = Config<typeof settings>;

const key = "turn-summary";

function showSummary(config: Settings, ctx: ExtensionContext, variants: string[] = []) {
  const entry = ctx.sessionManager.getBranch().findLast(e => e.type === "message" && e.message.role === "user");
  const at = entry?.type === "message" && entry.message.role === "user" ? entry.message.timestamp : undefined;
  if (at === undefined && !variants.length) return ctx.ui.setWidget(key, undefined);
  ctx.ui.setWidget(
    key,
    (tui, theme) => {
      const stop = startTicker(config.ageRefreshMs, () => tui.requestRender());
      return {
        [dockTurnSummary]: true as const,
        render(width) {
          const ago = at === undefined ? "" : age(at, Date.now(), { suffix: "ago" });
          const line =
            variants.map(v => [v, ago].filter(Boolean).join(" · ")).find(v => v.length <= width) ?? (ago || variants.at(-1) || "");
          return [theme.fg("dim", truncateToWidth(line, width))];
        },
        invalidate() {},
        dispose() {
          stop();
        },
      };
    },
    { placement: "aboveEditor" },
  );
}

export default function (pi: ExtensionAPI) {
  let turn: Turn | undefined;
  let refreshGit: (() => void) | undefined;
  let config = defaults(settings);

  const restore = (_event: unknown, ctx: ExtensionContext) => {
    turn = undefined;
    if (ctx.mode === "tui") showSummary(config, ctx);
  };
  pi.on("session_start", (event, ctx) => {
    config = readSettings(pi, settings, ctx);
    restore(event, ctx);
    refreshGit = showGit(config, ctx, () => turn !== undefined);
  });
  pi.on("session_shutdown", (_event, ctx) => {
    refreshGit = undefined;
    if (ctx.mode === "tui") ctx.ui.setWidget(gitKey, undefined);
  });
  pi.on("session_tree", restore);

  pi.on("agent_start", (_event, ctx) => {
    if (ctx.mode !== "tui" || turn) return;
    turn = startTurn(performance.now());
    ctx.ui.setWidget(key, undefined);
  });

  pi.on("message_end", ({ message }) => {
    if (turn && message.role === "assistant") turn = addUsage(turn, message.usage);
  });

  pi.on("agent_settled", ({ aborted }, ctx) => {
    const done = turn;
    turn = undefined;
    if (ctx.mode !== "tui") return;
    refreshGit?.();
    showSummary(config, ctx, aborted || !done ? [] : summaryVariants(done, performance.now()));
  });
}
