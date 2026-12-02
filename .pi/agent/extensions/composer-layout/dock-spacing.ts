import { visibleWidth } from "@earendil-works/pi-tui";
import { dockActivity, dockFill, dockQueue, dockTrailing, dockTurnSummary, type DockWidget } from "./roles.ts";

export const isDockBlank = (line: string | undefined) => line !== undefined && line.replace(/\x1b\[[0-9;:]*m/g, "").trim() === "";

// Where each row block sits above the composer, top to bottom.
// The turn group holds the turn summary or the live working line, then queued input, right against the composer.
const RANKS = ["fill", "reference", "activity", "summary", "working", "queue"] as const;
type Rank = (typeof RANKS)[number];
type Group = "fill" | "reference" | "activity" | "turn";
const groupOf = (rank: Rank): Group => (rank === "summary" || rank === "working" || rank === "queue" ? "turn" : rank);

// A row block from a widget (by its index among the container's children), the docked working line, or a gap.
export type DockSegment = { readonly source: number | "working" | "gap"; readonly rows: readonly string[] };

const rankOf = (child: DockWidget, rows: readonly string[]): Rank =>
  // Blank-only widgets deliberately hold the composer in place, so they keep their rows and position like fill.
  child[dockFill] || (rows.length > 0 && rows.every(isDockBlank))
    ? "fill"
    : child[dockTurnSummary]
      ? "summary"
      : child[dockQueue]
        ? "queue"
        : child[dockActivity]
          ? "activity"
          : "reference";

const trimBlank = (rows: readonly string[]): readonly string[] => {
  const first = rows.findIndex(line => !isDockBlank(line));
  if (first === -1) return [];
  const end = rows.findLastIndex(line => !isDockBlank(line)) + 1;
  return first === 0 && end === rows.length ? rows : rows.slice(first, end);
};

// Pi's loader indents its line one column; the dock is flush-left.
const flushLeft = (line: string) => line.replace(/^((?:\x1b\[[0-9;:]*m)*) /, "$1");

/**
 * Lay out the widgets above the composer: one separator row on top, then reference, background activity, and the
 * turn group, with one blank row between groups and between activity widgets. Child 0 is Pi's leading spacer.
 */
export function layoutDock(
  children: readonly DockWidget[],
  parts: readonly (readonly string[])[],
  working: readonly string[],
  statusEndsWithGap: boolean,
  width: number,
): DockSegment[] {
  if (!Number.isFinite(width) || width < 0) throw new Error("layoutDock requires a finite width");
  const placed: { rank: Rank; segment: DockSegment }[] = [];
  // A trailing widget's right-aligned text joins the turn summary row when both fit on one line.
  const trailing: string[] = [];
  children.forEach((child, index) => {
    if (index === 0) return;
    const rows = parts[index] ?? [];
    if (child[dockTrailing]) {
      const line = trimBlank(rows)[0]?.replace(/^ +/, "");
      if (line) trailing.push(line);
      return;
    }
    const rank = rankOf(child, rows);
    placed.push({ rank, segment: { source: index, rows: rank === "fill" ? rows : trimBlank(rows) } });
  });
  const workingRows = trimBlank(working).map(flushLeft);
  if (workingRows.length) placed.push({ rank: "working", segment: { source: "working", rows: workingRows } });
  placed.sort((a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank));
  for (const line of trailing) {
    const host = placed.findLast(({ rank, segment }) => rank === "summary" && segment.rows.length > 0);
    const row = host?.segment.rows.at(-1);
    const gap = row === undefined ? 0 : width - visibleWidth(row) - visibleWidth(line);
    if (host && row !== undefined && gap >= 2) {
      host.segment = { ...host.segment, rows: [...host.segment.rows.slice(0, -1), row + " ".repeat(gap) + line] };
    } else {
      const own = " ".repeat(Math.max(0, width - visibleWidth(line))) + line;
      const at = placed.findIndex(({ rank }) => RANKS.indexOf(rank) > RANKS.indexOf("summary"));
      placed.splice(at === -1 ? placed.length : at, 0, { rank: "summary", segment: { source: "gap", rows: [own] } });
    }
  }

  const out: DockSegment[] = [];
  let previous: Rank | undefined;
  for (const { rank, segment } of placed) {
    if (segment.rows.length === 0) {
      out.push(segment);
      continue;
    }
    const gap =
      previous !== undefined && previous !== "fill" && rank !== "fill" && (groupOf(previous) !== groupOf(rank) || rank === "activity");
    if (gap) out.push({ source: "gap", rows: [""] });
    out.push(segment);
    previous = rank;
  }
  // Reuse a blank row the status area already ends with as the separator.
  const separator = statusEndsWithGap ? [] : [""];
  return [{ source: 0, rows: separator }, ...out];
}
