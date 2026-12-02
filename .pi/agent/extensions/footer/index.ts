// Replaces Pi's footer with the session row (see layout.ts), routed-model labels (routing.ts), and MCP health (mcp.ts).
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { onComposerModeReader } from "../composer/api.ts";
import { compactCount } from "../lib/format.ts";
import { group, int, ms, readSettings, section, type Config } from "../lib/settings.ts";
import { startTicker } from "../lib/tui.ts";
import { activityRows, dashboardKey, sessionRow, stashKey } from "./layout.ts";
import { enabledMcpServers, mcpHealth } from "./mcp.ts";
import { noRouting, recordRouted, routedLabel, routedModelId, startPrompt } from "./routing.ts";

/** `settings.json` → `footer`. */
export const settings = section(
  "footer",
  group({
    contextPercent: group({
      warning: int(70, "Context use at which the percentage turns to the warning color", { min: 0, max: 100 }),
      error: int(90, "Context use at which the percentage turns to the error color", { min: 0, max: 100 }),
    }),
    refreshMs: ms(3000, "Re-render interval for statuses that change without an event", 250),
    mcpGraceMs: ms(15_000, "How long missing MCP servers show as connecting before they show as down"),
  }),
);

const window$ = (n: number): string => (n >= 1_000_000 ? compactCount(n, 1) : compactCount(n, 0));

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Caches a read for `ms`, since some reads walk the whole session or tool list. */
const fresh = <T>(ms: number, read: () => T) => {
  let at = -Infinity;
  let value: T;
  const get = (): T => {
    const now = performance.now();
    if (now - at >= ms) {
      value = read();
      at = now;
    }
    return value;
  };
  return Object.assign(get, {
    reset: () => {
      at = -Infinity;
    },
  });
};

const percentColor = ({ contextPercent }: Config<typeof settings>, percent: number | null | undefined): "dim" | "warning" | "error" =>
  percent == null || percent < contextPercent.warning ? "dim" : percent < contextPercent.error ? "warning" : "error";

export default function (pi: ExtensionAPI) {
  let routing = noRouting;
  let rerender = (): void => {};
  // Context usage is cached between frames; these events change it.
  let usageChanged = (): void => {};
  let readVimMode = (): string => "";
  onComposerModeReader(pi, read => {
    readVimMode = read ?? (() => "");
  });

  pi.on("model_select", () => {
    routing = noRouting;
    rerender();
  });
  pi.on("agent_start", () => {
    routing = startPrompt(routing);
  });
  pi.on("provider_stream_event", event => {
    const id = routedModelId(event.data);
    if (id === undefined || id === event.model) return;
    routing = recordRouted(routing, id);
    rerender();
  });

  pi.on("message_end", () => usageChanged());
  pi.on("turn_end", () => usageChanged());
  pi.on("session_compact", () => usageChanged());
  pi.on("session_tree", () => usageChanged());
  pi.on("model_select", () => usageChanged());

  pi.on("session_start", (_event, ctx: ExtensionContext) => {
    routing = noRouting;
    if (!ctx.hasUI) return;
    const config = readSettings(pi, settings, ctx);
    const servers = enabledMcpServers(ctx.cwd);
    const startedAt = Date.now();

    ctx.ui.setFooter((tui, theme, footerData) => {
      const unsub = footerData.onBranchChange(() => tui.requestRender());
      rerender = () => tui.requestRender();
      const dim = (s: string) => theme.fg("dim", s);
      const stopPoll = startTicker(config.refreshMs, () => tui.requestRender());

      const modelLabel = (): string => {
        const model = ctx.model;
        if (!model) return "no model";
        return routedLabel(model.name ?? model.id, routing, id => ctx.modelRegistry.find(model.provider, id)?.name);
      };

      const contextUsage = fresh(500, () => ctx.getContextUsage());
      usageChanged = contextUsage.reset;

      const mcpStatus = fresh(1000, (): string => {
        if (servers.length === 0) return "";
        const health = mcpHealth(servers, pi, Date.now() - startedAt, config.mcpGraceMs);
        switch (health.kind) {
          case "up":
            return "";
          case "connecting":
            return dim(`mcp connecting ${health.live}/${health.total}`);
          case "down":
            return theme.fg("warning", `mcp down: ${health.names.join(", ")}`);
        }
      });

      return {
        dispose() {
          unsub();
          rerender = () => {};
          usageChanged = () => {};
          stopPoll();
        },
        invalidate() {},
        render(width: number): string[] {
          const usage = contextUsage();
          const level = pi.getThinkingLevel();
          const win = usage?.contextWindow ?? ctx.model?.contextWindow;
          const pct = usage?.percent == null ? undefined : `${usage.percent.toFixed(1)}%`;

          const head = [modelLabel(), win ? window$(win) : "", level === "off" ? "" : cap(level)].filter(Boolean).join(" ");
          const mode = readVimMode();
          const modeColor = mode === "INSERT" ? "muted" : /^NORMAL\b/.test(mode) ? "mdLink" : "accent";
          const modePrefix = mode ? theme.fg(modeColor, mode) + dim(" · ") : "";
          const left = modePrefix + dim(head) + (pct ? dim(" · ") + theme.fg(percentColor(config, usage?.percent), pct) : "");

          const extensionStatuses = footerData.getExtensionStatuses();
          const otherStatuses = [...extensionStatuses]
            .filter(([key, status]) => key !== stashKey && key !== dashboardKey && status.trim())
            .map(([key, status]) => (key === "usage" ? dim(status) : status));
          const statuses = [mcpStatus(), ...otherStatuses].filter(Boolean).join("  ");

          const row = sessionRow({ left, statuses, cwd: ctx.cwd, branch: footerData.getGitBranch() ?? undefined }, width, theme);
          return [...activityRows(extensionStatuses, width, theme), row];
        },
      };
    });
  });
}
