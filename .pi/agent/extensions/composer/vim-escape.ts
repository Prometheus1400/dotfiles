// Make a two-key chord (default "jj") typed quickly in INSERT mode act as Esc (-> NORMAL) in pi-vim.
// pi-vim has no insert-mapping option, so this watches raw terminal input.
// The chord's first key in INSERT mode is held for up to `timeoutMs` (like vim's timeoutlen):
//   - second key in time  -> swallowed, Esc is sent instead
//   - any other key / timeout -> the held key is inserted at the cursor
// Handles both legacy input ("j") and kitty-protocol input ("\x1b[106u"),
// and ignores key-release events so a release doesn't flush the held key.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, type KeyId } from "@earendil-works/pi-tui";
import type { ComposerConfig } from "./config.ts";
import { bindFocus, type Composer } from "./focus.ts";

const chordKey = /^[a-z0-9`\-=[\];',./]$/;
const isChordKey = (key: string): key is KeyId => chordKey.test(key);
/** Legacy input sends the character; the kitty protocol sends a key event. */
const typed = (data: string, key: string) => data === key || (isChordKey(key) && matchesKey(data, key));

export function registerVimEscape(pi: ExtensionAPI, config: () => ComposerConfig["vimEscape"]) {
  let mode = "insert";
  pi.events.on("pi-vim:mode-change", event => {
    if (event && typeof event === "object" && "mode" in event && typeof event.mode === "string") mode = event.mode;
  });

  let dispose: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    dispose?.();
    const { chord, timeoutMs } = config();
    const [first = "j", second = "j"] = [...chord];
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
      ctx.ui.pasteToEditor(first);
      // pasteToEditor from a timer does not repaint; nudge a render.
      ctx.ui.setStatus("vim-jj", " ");
      ctx.ui.setStatus("vim-jj", undefined);
    };

    const off = ctx.ui.onTerminalInput(data => {
      if (isKeyRelease(data)) return;
      const editor = focus.get();
      if (!editor || mode !== "insert") {
        clear();
        return;
      }
      if (target && target !== editor) clear();
      if (pending !== null) {
        if (typed(data, second)) {
          clear();
          return { data: "\x1b" };
        }
        flush();
      }
      if (typed(data, first)) {
        target = editor;
        pending = setTimeout(flush, timeoutMs);
        return { consume: true };
      }
      return undefined;
    });
    dispose = () => {
      clear();
      off();
      focus.dispose();
    };
  });
  pi.on("session_shutdown", () => {
    dispose?.();
    dispose = undefined;
  });
}
