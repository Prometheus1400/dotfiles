import { stripTerminalSequences, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Call } from "./call-store.ts";
import { kindOf, outputRail } from "./draw.ts";
import { headline } from "./headline.ts";
import { nestedCalls, type SummaryContext } from "./summary.ts";

const textTail = (th: Theme, call: Call, width: number, count: number): string[] => {
  const output = stripTerminalSequences(call.output).trimEnd();
  const color = call.status === "fail" ? "error" : "muted";
  const rows: string[] = [];
  for (let end = output.length; end > 0 && rows.length < count;) {
    const start = output.lastIndexOf("\n", end - 1) + 1;
    if (start < end) {
      const line = th.fg(color, output.slice(start, end).replaceAll("\t", "  "));
      rows.unshift(...wrapTextWithAnsi(line, width).slice(-(count - rows.length)));
    }
    end = start - 1;
  }
  return rows;
};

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
  const cap = thinking && !call ? Math.min(4, ctx.config.previewRows.thinking) : 4;
  let lines: string[] = [];
  if (call) {
    const nested = nestedCalls(ctx, call);
    const kind = kindOf(call.name);
    lines = nested.length
      ? nested.map(c => th.fg(c.failed ? "error" : "muted", `${c.failed ? "✗" : "·"} ${c.name}`))
      : kind === "bash" || kind === "web_search" ? textTail(th, call, room, cap) : [];
  } else if (thinking) {
    const tail = stripTerminalSequences(thinking).trim().split("\n")
      .flatMap(line => wrapTextWithAnsi(th.italic(th.fg("thinkingText", line.replaceAll("\t", "  "))), room));
    lines = [th.fg("thinkingMedium", headline(thinking)), ...tail.slice(-3)];
  }
  return (cap > 0 ? lines.slice(-cap) : []).map((line, i, all) =>
    outputRail(th, i === all.length - 1) + truncateToWidth(line, room, "…"));
};
