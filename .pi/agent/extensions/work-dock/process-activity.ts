import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { formatElapsed } from "./inspector.ts";

export type ActivityProcess = {
  id: string;
  name: string;
  status: string;
  startTime?: number;
};

const SEP = " · ";
const MAX_ROWS = 3;

type Row = { process: ActivityProcess; kind: "running" | "stopping" };

/** Live processes, oldest first. Finished ones leave the widget at once; the process tool already reports how they ended. */
export const activityRows = (processes: readonly ActivityProcess[]): Row[] => processes.flatMap((process): Row[] =>
  process.status === "running" ? [{ process, kind: "running" }]
    : process.status === "terminating" || process.status === "terminate_timeout" ? [{ process, kind: "stopping" }] : [])
  .sort((a, b) => (a.process.startTime ?? 0) - (b.process.startTime ?? 0));

export const renderProcessActivity = (
  processes: readonly ActivityProcess[], lastLine: (id: string) => string | undefined,
  width: number, now: number, theme: Theme,
): string[] => {
  const rows = activityRows(processes);
  if (!rows.length || width <= 4) return [];
  const visible = rows.slice(0, MAX_ROWS);
  const overflow = rows.length - visible.length;
  const lines = [theme.fg("accent", "Processes")];
  for (const [index, { process, kind }] of visible.entries()) {
    const rail = theme.fg("borderMuted", !overflow && index === visible.length - 1 ? "╰ " : "│ ");
    const stopping = kind === "stopping";
    const mark = stopping ? theme.fg("warning", "◌ ") : theme.fg("success", "● ");
    const elapsed = typeof process.startTime === "number" ? formatElapsed(now - process.startTime) : "";
    const divider = theme.fg("dim", SEP);
    const facts = [...(stopping ? [theme.fg("warning", "stopping")] : []), ...(elapsed ? [theme.fg("muted", elapsed)] : [])];
    const tail = facts.length ? divider + facts.join(divider) : "";
    const room = width - visibleWidth(rail + mark + tail);
    let row = rail + mark + truncateToWidth(process.name, Math.max(1, room), "…") + tail;
    const line = lastLine(process.id)?.replace(/\s+/gu, " ").trim();
    const space = width - visibleWidth(row + SEP);
    if (line && space >= 8) row += divider + theme.fg("dim", truncateToWidth(line, space, "…"));
    lines.push(row);
  }
  if (overflow) lines.push(theme.fg("borderMuted", "╰ ") + theme.fg("muted", `+${overflow} more`));
  return lines.map((line) => truncateToWidth(line, width));
};
