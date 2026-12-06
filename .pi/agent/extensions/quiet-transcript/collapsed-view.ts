export type CollapsedView = "compact" | "grouped" | "auto";

export function collapsedView(value: unknown): CollapsedView {
  return value === "grouped" || value === "auto" ? value : "compact";
}

export function useGroupedView(mode: CollapsedView, compactWidth: number, availableWidth: number): boolean {
  return mode === "grouped" || (mode === "auto" && compactWidth > availableWidth);
}

// Fit a prefix of whole details, leaving room to report how many were omitted.
export function fitSummaryDetails(
  details: readonly string[],
  width: number,
  measure: (text: string) => number,
  separator: string,
  overflow: (count: number) => string,
): string {
  if (width <= 0 || !details.length) return "";
  const separatorWidth = measure(separator);
  let prefixWidth = 0;
  let best = -1;
  let marker = "";
  for (let shown = 0; shown <= details.length; shown++) {
    if (shown > 0) prefixWidth += measure(details[shown - 1]!) + (shown > 1 ? separatorWidth : 0);
    if (prefixWidth > width) break;
    const omitted = details.length - shown;
    const suffix = omitted ? overflow(omitted) : "";
    if (prefixWidth + (omitted ? measure(suffix) + (shown ? separatorWidth : 0) : 0) <= width) {
      best = shown;
      marker = suffix;
    }
  }
  return best < 0 ? "" : [...details.slice(0, best), ...(marker ? [marker] : [])].join(separator);
}
