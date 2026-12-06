// Selection and scrolling for keyboard-driven lists.

/** Move `index` by `delta` within `count` items. An empty list has no selection (returns 0). */
export function moveSelection(index: number, delta: number, count: number, edge: "clamp" | "wrap" = "clamp"): number {
  if (count <= 0) return 0;
  const next = index + delta;
  return edge === "wrap" ? ((next % count) + count) % count : Math.min(count - 1, Math.max(0, next));
}

/** Keep a previous selection valid after the list changes length. */
export const clampSelection = (index: number, count: number): number => (count <= 0 ? 0 : Math.min(count - 1, Math.max(0, index)));

/**
 * The first visible row when showing `limit` of `count` rows with `index` selected. `center` keeps the selection
 * mid-window; `end` scrolls only once the selection reaches the window's last row.
 */
export function windowStart(index: number, count: number, limit: number, anchor: "center" | "end" = "center"): number {
  if (count <= limit) return 0;
  const want = anchor === "center" ? index - Math.floor(limit / 2) : index - limit + 1;
  return Math.max(0, Math.min(want, count - limit));
}
