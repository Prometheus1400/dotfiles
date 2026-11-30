import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component, EditorComponent, TUI } from "@earendil-works/pi-tui";

export type Composer = EditorComponent & {
  focused?: boolean;
  getCursor?(): { line: number; col: number };
  getMode?(): string;
  getModeLabel?(): string;
  isShowingAutocomplete?(): boolean;
};

// Both Pi TUI modes support this; the extension-facing TUI interface omits it.
export const getFocus = (tui: TUI) => (tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
export const getComposer = (tui: TUI): Composer | undefined => {
  const focus = getFocus(tui) as Partial<Composer> | null | undefined;
  if (focus && !tui.hasOverlay() && typeof focus.getText === "function" && typeof focus.setText === "function"
      && typeof focus.handleInput === "function") return focus as Composer;
};

export const bindFocus = (ctx: ExtensionContext, key: string) => {
  let tui: TUI | undefined;
  if (ctx.mode === "tui") ctx.ui.setWidget(key, (ui) => {
    tui = ui;
    return { invalidate() {}, render: () => [], dispose() { tui = undefined; } };
  });
  return {
    get: () => tui && getComposer(tui),
    dispose() { if (tui) ctx.ui.setWidget(key, undefined); },
  };
};
