// Make "jj" typed quickly in INSERT mode act as Esc (-> NORMAL) in pi-vim.
// pi-vim has no insert-mapping option, so this watches raw terminal input.
// A "j" in INSERT mode is held for up to TIMEOUT_MS (like vim's timeoutlen):
//   - second "j" in time  -> swallowed, Esc is sent instead
//   - any other key / timeout -> the held "j" is inserted at the cursor
// Handles both legacy input ("j") and kitty-protocol input ("\x1b[106u"),
// and ignores key-release events so a release doesn't flush the held "j".
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey } from "@earendil-works/pi-tui";
import { bindFocus, type Composer } from "./composer/focus.ts";

const TIMEOUT_MS = 250;

export default function (pi: ExtensionAPI) {
  let mode = "insert";
  pi.events.on("pi-vim:mode-change", (event) => {
    if (event && typeof event === "object" && "mode" in event && typeof event.mode === "string") mode = event.mode;
  });

  let dispose: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    dispose?.();
    const focus = bindFocus(ctx, "vim-jj-focus");
    mode = "insert";
    let pending: ReturnType<typeof setTimeout> | null = null;

    let target: Composer | undefined;
    const clear = () => {
      if (pending !== null) clearTimeout(pending);
      pending = null;
      target = undefined;
    };
    const flush = () => {
      const insert = target && focus.get() === target && mode === "insert";
      clear();
      if (!insert) return;
      ctx.ui.pasteToEditor("j");
      // pasteToEditor from a timer does not repaint; nudge a render.
      ctx.ui.setStatus("vim-jj", " ");
      ctx.ui.setStatus("vim-jj", undefined);
    };

    const off = ctx.ui.onTerminalInput((data) => {
      if (isKeyRelease(data)) return;
      const editor = focus.get();
      if (!editor || mode !== "insert") { clear(); return; }
      if (target && target !== editor) clear();
      const isJ = data === "j" || matchesKey(data, "j");
      if (pending !== null) {
        if (isJ) {
          clear();
          return { data: "\x1b" };
        }
        flush();
        return undefined;
      }
      if (isJ) {
        target = editor;
        pending = setTimeout(flush, TIMEOUT_MS);
        return { consume: true };
      }
      return undefined;
    });
    dispose = () => { clear(); off(); focus.dispose(); };
  });
  pi.on("session_shutdown", () => { dispose?.(); dispose = undefined; });
}
