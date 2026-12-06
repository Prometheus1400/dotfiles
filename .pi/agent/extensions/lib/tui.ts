import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

/**
 * Run `fn` with the interactive TUI. Extensions only receive it through a widget factory, so this mounts an
 * empty widget under `key` and removes it again before it draws.
 */
export function withTui(ctx: Pick<ExtensionContext, "mode" | "ui">, key: string, fn: (tui: TUI) => void): void {
  if (ctx.mode !== "tui") return;
  ctx.ui.setWidget(key, tui => {
    fn(tui);
    return { render: () => [], invalidate() {} };
  });
  ctx.ui.setWidget(key, undefined);
}

/** Call `tick` every `ms` without keeping the process alive. Returns a disposer. */
export function startTicker(ms: number, tick: () => void): () => void {
  const timer = setInterval(tick, ms);
  timer.unref?.();
  return () => clearInterval(timer);
}
