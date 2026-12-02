import { watchFile, unwatchFile } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, type TuiMainScreen } from "@earendil-works/pi-tui";
import { dockFill } from "../composer-layout/roles.ts";
import { promptSpacer } from "./dock.ts";
import { widgetEnd, widgetRows, widgetWidth } from "./geometry.ts";
import { errorMessage, readDocument, type Document } from "./shared.ts";
import { createMarkdownView, type ViewOptions } from "./view.ts";

const widgetKey = "md-viewer";

type Widget = {
  readonly path: string;
  readonly open: boolean;
  show(doc: Document): void;
  setHidden(hidden: boolean): void;
  setNotice(message: string): void;
  resetRenderer(): void;
  close(options?: { keepComposerDocked?: boolean }): Promise<void> | undefined;
};

export function openWidget(
  ctx: ExtensionContext,
  initial: Document,
  options: () => ViewOptions,
  maxColumns: number,
  watchIntervalMs: number,
) {
  let widget: Widget | undefined;
  ctx.ui.setWidget(widgetKey, (tui, theme) => {
    let available = 0;
    let documentRows = 0;
    let lastFrame = [widgetEnd];
    let measuring = false;
    let queued = false;
    let hidden = false;
    let disposed = false;
    const view = createMarkdownView(tui, theme, initial, options, () => available);
    const focused = () => (tui as Partial<Pick<TuiMainScreen, "getFocusedComponent">>).getFocusedComponent?.();
    const composer = focused();
    const measure = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (hidden || disposed) return;
        // Measure after the paint; the linear render reuses the widget's last frame.
        measuring = true;
        let next: number;
        try {
          const { columns, rows } = tui.terminal;
          const lines = tui.render(columns);
          documentRows = lines.length;
          next = widgetRows(
            lines,
            rows,
            tui.mode === "fullscreen"
              ? {
                  transcriptRows: tui.children[0]?.render(columns).length ?? 0,
                  previewRows: lastFrame.length,
                }
              : undefined,
          );
        } finally {
          measuring = false;
        }
        if (available !== next) {
          available = next;
          tui.requestRender();
        }
      });
    };
    const off = ctx.ui.onTerminalInput(data => {
      if (!composer || focused() !== composer || !view.canScroll()) return;
      const isAutocompleteOpen = (composer as { isShowingAutocomplete?: () => boolean }).isShowingAutocomplete?.();
      const barePaging = tui.mode === "regular" && !isAutocompleteOpen;
      const pageUp = matchesKey(data, "alt+pageUp") || (barePaging && matchesKey(data, "pageUp"));
      const pageDown = matchesKey(data, "alt+pageDown") || (barePaging && matchesKey(data, "pageDown"));
      const halfUp = !isAutocompleteOpen && matchesKey(data, "ctrl+u");
      const halfDown = !isAutocompleteOpen && matchesKey(data, "ctrl+d");
      const direction =
        pageUp || halfUp || matchesKey(data, "alt+up") ? -1 : pageDown || halfDown || matchesKey(data, "alt+down") ? 1 : undefined;
      if (direction === undefined) return;
      if (!isKeyRelease(data)) view.scroll(direction, pageUp || pageDown ? "page" : halfUp || halfDown ? "half" : "lines");
      return { consume: true };
    });
    let path = initial.path;
    let closing: Promise<void> | undefined;
    let stopWatching = () => {};
    const observe = (doc: Document) => {
      stopWatching();
      path = doc.path;
      view.show(doc);
      let stopped = false;
      let generation = 0;
      const refresh = async () => {
        const seen = ++generation;
        try {
          const updated = await readDocument(ctx.cwd, doc.path);
          if (!stopped && seen === generation) view.show(updated);
        } catch (error) {
          if (!stopped && seen === generation) view.setNotice(`File unavailable: ${errorMessage(error)}`);
        }
      };
      // Poll the path rather than its inode so atomic saves also refresh the preview.
      watchFile(doc.path, { interval: watchIntervalMs, persistent: false }, refresh);
      stopWatching = () => {
        stopped = true;
        unwatchFile(doc.path, refresh);
      };
      void refresh();
    };
    observe(initial);
    widget = {
      get path() {
        return path;
      },
      get open() {
        return !disposed;
      },
      show: observe,
      setHidden(value) {
        hidden = value;
        view.setHidden(value);
        tui.requestRender();
      },
      setNotice: view.setNotice,
      resetRenderer: view.resetRenderer,
      close({ keepComposerDocked } = {}) {
        if (!disposed) {
          if (keepComposerDocked && tui.mode === "regular" && !hidden && documentRows > 0) {
            // Replace the image with the same number of blank rows in the next paint.
            // Shrinking abruptly pulls the composer up in Pi's regular-mode scrollback.
            const screen = (tui as Partial<Pick<TuiMainScreen, "captureRenderState">>).captureRenderState?.();
            const rows = tui.terminal.rows;
            const target = Math.max(documentRows, (screen?.previousViewportTop ?? 0) + rows);
            const height = Math.min(rows - 1, lastFrame.length + target - documentRows);
            ctx.ui.setWidget(widgetKey, tui => promptSpacer(tui, height, target));
          } else {
            ctx.ui.setWidget(widgetKey, undefined);
          }
        }
        return closing;
      },
    };
    return {
      [dockFill]: true,
      render(columns: number) {
        if (hidden || disposed) return [];
        if (measuring) return lastFrame;
        measure();
        const width = widgetWidth(columns, maxColumns);
        const margin = " ".repeat(Math.max(0, Math.floor((columns - width) / 2)));
        const preview = view.component.render(width);
        lastFrame = [...Array<string>(Math.max(0, available - preview.length)).fill(""), ...preview.map(row => (row ? margin + row : row))];
        const last = Math.max(0, lastFrame.length - 1);
        lastFrame[last] = (lastFrame[last] ?? "") + widgetEnd;
        return lastFrame;
      },
      invalidate: view.component.invalidate,
      dispose() {
        if (disposed) return;
        disposed = true;
        off();
        stopWatching();
        closing = view.dispose();
      },
    };
  });
  return widget;
}
