import type { TUI } from "@earendil-works/pi-tui";
import { dockFill } from "../composer-layout/roles.ts";
import { promptSpacerRows } from "./geometry.ts";

export function promptSpacer(tui: TUI, initialRows: number, initialDocumentRows: number) {
  let blanks = Array<string>(initialRows).fill("");
  let target = initialDocumentRows;
  let viewport = tui.terminal.rows;
  let queued = false;
  let measuring = false;
  let disposed = false;

  return {
    [dockFill]: true,
    render() {
      if (!queued && !measuring && !disposed && blanks.length) {
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (disposed) return;
          const { columns, rows } = tui.terminal;
          if (rows !== viewport) {
            target = Math.max(rows, target + rows - viewport);
            viewport = rows;
          }
          measuring = true;
          try {
            const desired = promptSpacerRows(target, tui.render(columns).length, blanks.length, rows);
            if (desired !== blanks.length) {
              blanks = Array<string>(desired).fill("");
              tui.requestRender();
            }
          } finally {
            measuring = false;
          }
        });
      }
      return tui.mode === "regular" ? blanks : [];
    },
    invalidate() {},
    dispose() {
      disposed = true;
    },
  };
}
