import { stripTerminalSequences, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Call } from "./call-store.ts";
import { kindOf, outputRail } from "./draw.ts";
import { headline } from "./headline.ts";
import { nestedCalls, type SummaryContext } from "./summary.ts";

/** Transient detail belongs next to the composer, not in the transcript being read back. */
export const livePaneRows = (
  ctx: SummaryContext,
  th: Theme,
  active: readonly Call[],
  thought: string,
  width: number,
): string[] => {
  const thinking = ctx.thinkingVisible() ? thought : "";
  const room = Math.max(1, width - 2);
  const call = active[0];
  let lines: string[] = [];
  if (call) {
    const nested = nestedCalls(ctx, call);
    lines = nested.length
      ? nested.map(c => th.fg(c.failed ? "error" : "muted", `${c.failed ? "✗" : "·"} ${c.name}`))
      : kindOf(call.name) === "bash" ? stripTerminalSequences(call.output).trimEnd().split("\n").filter(Boolean)
          .flatMap(line => wrapTextWithAnsi(th.fg(call.status === "fail" ? "error" : "muted", line.replaceAll("\t", "  ")), room)) : [];
  } else if (thinking) {
    const tail = stripTerminalSequences(thinking).trim().split("\n")
      .flatMap(line => wrapTextWithAnsi(th.italic(th.fg("thinkingText", line.replaceAll("\t", "  "))), room));
    lines = [th.fg("thinkingMedium", headline(thinking)), ...tail.slice(-3)];
  }
  const cap = thinking && !call ? Math.min(4, ctx.config.previewRows.thinking) : 4;
  return (cap > 0 ? lines.slice(-cap) : []).map((line, i, all) =>
    outputRail(th, i === all.length - 1) + truncateToWidth(line, room, "…"));
};
