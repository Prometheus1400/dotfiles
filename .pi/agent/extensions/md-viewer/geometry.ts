// Invisible suffix on the widget's last row, before the composer and footer.
export const widgetEnd = "\u2063\u2060\u2063\u2060\u2063";

export function widgetWidth(columns: number, maxColumns: number): number {
  return Math.min(maxColumns, Math.max(1, columns - 2));
}

export function widgetRows(
  lines: readonly string[],
  viewportRows: number,
  fullscreen?: { transcriptRows: number; previewRows: number },
): number {
  const last = lines.findLastIndex(line => line.endsWith(widgetEnd));
  if (last === -1) return 0;
  const below = lines.length - 1 - last;
  // Fullscreen keeps the status and pending messages above the widget in its dock.
  // Regular mode puts them in scrollback; leave a row at that history boundary.
  const above = fullscreen ? Math.max(0, last + 1 - fullscreen.previewRows - fullscreen.transcriptRows) : 0;
  return Math.max(0, viewportRows - below - above - 1);
}

export function promptSpacerRows(target: number, documentRows: number, currentSpacer: number, viewportRows: number) {
  return Math.max(0, Math.min(viewportRows - 1, target - (documentRows - currentSpacer)));
}
