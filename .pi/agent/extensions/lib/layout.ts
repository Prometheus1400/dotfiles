import { homedir } from "node:os";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

/** `/home/me/x` → `~/x`. */
export const tildePath = (path: string, home = homedir()): string =>
  path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;

/** The tail of `path` that fits `width` columns: the whole path, `…/projects/temp`, the last segment, or `""`. */
export function tailPath(path: string, width: number): string {
  if (visibleWidth(path) <= width) return path;
  const parts = path.split("/").filter(Boolean);
  let out = parts.pop() ?? "";
  if (visibleWidth(out) > width) return "";
  while (parts.length && visibleWidth(`…/${parts.at(-1)}/${out}`) <= width) out = `${parts.pop()}/${out}`;
  return parts.length && visibleWidth(`…/${out}`) <= width ? `…/${out}` : out;
}

/** `text` padded with spaces to `width` columns (never truncated). */
export const padEnd = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - visibleWidth(text)));
export const padStart = (text: string, width: number): string => " ".repeat(Math.max(0, width - visibleWidth(text))) + text;

/** `left`, then `right` flush against column `width`, when both fit with at least `gap` columns between. */
export function spread(left: string, right: string, width: number, gap = 1): string | undefined {
  const space = width - visibleWidth(left) - visibleWidth(right);
  return space >= gap ? left + " ".repeat(space) + right : undefined;
}

/** The first candidate that fits `width` columns, else the last one truncated. */
export function firstFit(candidates: readonly string[], width: number, ellipsis = "…"): string {
  const fit = candidates.find(c => visibleWidth(c) <= width);
  return fit ?? truncateToWidth(candidates.at(-1) ?? "", width, ellipsis);
}

/**
 * Fields joined by `separator`, dropping trailing fields until the row fits `width`.
 * Fields are in priority order; empty fields are skipped.
 */
export function fitFields(fields: readonly string[], width: number, separator: string, ellipsis = "…"): string {
  const kept = fields.filter(Boolean);
  while (kept.length > 1 && visibleWidth(kept.join(separator)) > width) kept.pop();
  return truncateToWidth(kept.join(separator), width, ellipsis);
}

const RESET = "\x1b[0m";
const BG_OFF = "\x1b[49m";

/** Keep background `bg` across resets inside `text`, so styled spans don't punch holes in it. */
export const underBackground = (text: string, bg: string): string => bg + text.replaceAll(RESET, `${RESET}${bg}`).replaceAll(BG_OFF, bg);
