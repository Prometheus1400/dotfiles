// Optional stash and review activity, followed by the session status row.
//   <model> <window> <thinking> · <ctx %>          <extension statuses>  <cwd> · <branch> · <git>
// When the row is tight, statuses go first, then the stack position. The cwd's leading directories
// then shrink to `…/` while the git phrase shortens, the cwd is dropped, and the branch always stays.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getOsc8LinkAtColumn, hyperlink, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { tailPath, tildePath } from "../lib/layout.ts";
import type { GitPhrases } from "./git.ts";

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
/** Room the cwd keeps before the git phrase shortens. */
const MIN_PATH = 12;
const GAP = 3;

export type SessionRow = {
  /** Already styled: mode, model head, and context percentage. */
  readonly left: string;
  /** Already styled and joined. */
  readonly statuses: string;
  readonly cwd: string;
  /** Already styled. */
  readonly branch: string | undefined;
  /** Already styled. */
  readonly git: GitPhrases<string>;
};

export function sessionRow({ left, statuses: allStatuses, cwd, branch, git }: SessionRow, width: number, theme: Theme): string {
  const dim = (s: string) => theme.fg("dim", s);
  const separator = dim(" · ");
  const separatorWidth = visibleWidth(separator);
  const statuses =
    allStatuses && width - visibleWidth(left) - visibleWidth(allStatuses) - separatorWidth - GAP >= MIN_WHERE ? allStatuses : "";
  const taken = visibleWidth(left) + (statuses ? visibleWidth(statuses) + separatorWidth : 0) + GAP;
  const room = Math.max(0, width - taken - (branch ? visibleWidth(branch) + separatorWidth : 0));
  const home = tildePath(cwd);
  const fits = (phrase: string, keep: number) => visibleWidth(phrase) + separatorWidth + keep <= room;
  const phrase =
    (git.wide !== undefined && fits(git.wide, visibleWidth(home)) ? git.wide : undefined) ??
    git.fit.find(p => fits(p, Math.min(MIN_PATH, visibleWidth(home)))) ??
    git.fit.findLast(p => fits(p, 0)) ??
    "";
  const pathRoom = room - (phrase ? visibleWidth(phrase) + separatorWidth : 0);
  const path = pathRoom > 0 ? dim(tailPath(home, pathRoom)) : "";
  const where = [path, branch ?? "", phrase].filter(Boolean).join(separator);
  const right = [statuses, where].filter(Boolean).join(separator);
  const space = width - visibleWidth(left) - visibleWidth(right);
  return truncateToWidth(space >= 1 ? left + " ".repeat(space) + right : left, width);
}
