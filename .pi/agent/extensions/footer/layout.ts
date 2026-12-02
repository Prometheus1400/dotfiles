// Optional stash and review activity, followed by the session status row.
//   <model> <window> <thinking> · <ctx %>          <extension statuses>  <cwd> · <branch>
// The cwd gives way first when the row is tight: its leading directories shrink to `…/`, then it
// is dropped and only the branch stays.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getOsc8LinkAtColumn, hyperlink, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { tailPath, tildePath } from "../lib/layout.ts";

type Theme = ExtensionContext["ui"]["theme"];

export const stashKey = "prompt-stash";
export const dashboardKey = "pi-dashboard";

/** Stash and review statuses, which get their own row(s) above the session row. */
export function activityRows(statuses: ReadonlyMap<string, string>, width: number, theme: Theme): string[] {
  const stash = statuses.get(stashKey);
  const review = statuses.get(dashboardKey);
  if (!review) return stash ? [truncateToWidth(stash, width)] : [];
  const reviewWidth = visibleWidth(review);
  if (stash && width - reviewWidth - 3 >= Math.min(28, visibleWidth(stash))) {
    const left = truncateToWidth(stash, width - reviewWidth - 3);
    return [left + " ".repeat(width - visibleWidth(left) - reviewWidth) + review];
  }
  const url = reviewWidth > width ? getOsc8LinkAtColumn(review, reviewWidth - 1) : undefined;
  const reviewRow = url ? hyperlink(theme.fg("accent", truncateToWidth("Open dashboard ↗", width)), url) : truncateToWidth(review, width);
  return stash ? [truncateToWidth(stash, width), reviewRow] : [reviewRow];
}

/** Room the location keeps before statuses give way. */
const MIN_WHERE = 14;
const GAP = 3;

export type SessionRow = {
  /** Already styled: mode, model head, and context percentage. */
  readonly left: string;
  /** Already styled and joined. */
  readonly statuses: string;
  readonly cwd: string;
  readonly branch: string | undefined;
};

export function sessionRow({ left, statuses: allStatuses, cwd, branch }: SessionRow, width: number, theme: Theme): string {
  const dim = (s: string) => theme.fg("dim", s);
  const separator = dim(" · ");
  const separatorWidth = visibleWidth(separator);
  const statuses =
    allStatuses && width - visibleWidth(left) - visibleWidth(allStatuses) - separatorWidth - GAP >= MIN_WHERE ? allStatuses : "";
  const taken = visibleWidth(left) + (statuses ? visibleWidth(statuses) + separatorWidth : 0) + GAP;
  const room = Math.max(0, width - taken);
  const branchPart = branch ?? "";
  const pathRoom = room - (branchPart ? visibleWidth(branchPart) + 3 : 0);
  const path = pathRoom > 0 ? tailPath(tildePath(cwd), pathRoom) : "";
  const where = dim([path, branchPart].filter(Boolean).join(" · "));
  const right = [statuses, where].filter(Boolean).join(separator);
  const space = width - visibleWidth(left) - visibleWidth(right);
  return truncateToWidth(space >= 1 ? left + " ".repeat(space) + right : left, width);
}
