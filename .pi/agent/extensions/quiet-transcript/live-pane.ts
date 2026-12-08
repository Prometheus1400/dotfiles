import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { nestedIcon, nestedName } from "./api.ts";
import type { Call } from "./call-store.ts";
import { kindOf } from "./draw.ts";
import { splitThought } from "./headline.ts";
import { nestedCalls, type SummaryContext } from "./summary.ts";

const lastLine = (text: string): string =>
  stripTerminalSequences(text)
    .split("\n")
    .map(line => line.replaceAll("\t", "  ").trim())
    .filter(Boolean)
    .at(-1) ?? "";

/** The newest output of the running call, or the latest thought, for the end of the working row. */
export const liveDetail = (ctx: SummaryContext, th: Theme, call: Call | undefined, thought: string): string => {
  if (call) {
    const nested = nestedCalls(ctx, call).at(-1);
    if (nested) return `${nestedIcon(th, nested.status)} ${th.fg(nested.status === "error" ? "error" : "muted", nestedName(nested.name))}`;
    const kind = kindOf(call.name);
    const line = kind === "bash" || kind === "web_search" ? lastLine(call.output) : "";
    return line ? th.fg(call.status === "fail" ? "error" : "muted", line) : "";
  }
  const line = ctx.thinkingVisible() && thought ? lastLine(splitThought(thought).body) : "";
  return line ? th.italic(th.fg("thinkingText", line)) : "";
};
