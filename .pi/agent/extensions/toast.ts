import { InteractiveMode, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mixColors, rgbColor, truncateToWidth, visibleWidth, type OverlayOptions } from "@earendil-works/pi-tui";
import { toastChannel, type ToastRequest, type ToastTone } from "./toast/api.ts";

const holdMs = 4_500;
const fadeStepMs = 100;
const fadeSteps = 5;
const toastHeight = 3;
const baseMargin = 6;
const maxToasts = 4;
const maxWidth = 44;

type Toast = {
  readonly options: OverlayOptions & { margin: { bottom: number; right: number; left: number } };
  readonly key: string | undefined;
  close: () => void;
};

// Pi writes built-in status notices into the transcript. Those matching toastedStatus
// become toasts instead; the shared key keeps one patch across extension reloads.
const toastedStatus = /^(Tool output:|Reloaded )/u;
type StatusHost = { showStatus(message: string): void };
const statusKey = Symbol.for("kaleb.pi.toast.status");
type PatchedProto = StatusHost & { [statusKey]?: { sink?: (message: string) => void; original: StatusHost["showStatus"] } };

const patchStatus = (sink: (message: string) => void): (() => void) => {
  const proto = InteractiveMode.prototype as unknown as PatchedProto;
  if (typeof proto.showStatus !== "function") return () => {};
  const state = proto[statusKey] ??= (() => {
    const original = proto.showStatus;
    const patched = { original, sink: undefined as ((message: string) => void) | undefined };
    proto.showStatus = function (this: StatusHost, message: string) {
      if (patched.sink && toastedStatus.test(message)) patched.sink(message);
      else patched.original.call(this, message);
    };
    return patched;
  })();
  state.sink = sink;
  return () => {
    if (state.sink === sink) state.sink = undefined;
  };
};

// The event bus is untyped at runtime, so anything that is not a toast request is dropped here.
const parseRequest = (value: unknown): ToastRequest | undefined => {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && typeof (value as { message?: unknown }).message === "string") {
    return value as ToastRequest;
  }
  return undefined;
};

// Built-in "Tool output: x" notices match Ctrl+O's toasts and stack with them.
const statusRequest = (message: string): ToastRequest => {
  const tool = /^Tool output: (.*)$/u.exec(message);
  return tool ? { title: "Tool output", message: tool[1]! } : { title: "Pi", message, key: "pi-status" };
};

const clean = (text: string) => text.replace(/\s+/gu, " ").replace(/\p{Cc}/gu, "").trim();

const edgeToken = { info: "borderMuted", success: "success", warning: "warning", error: "error" } as const satisfies Record<ToastTone, string>;

export default function (pi: ExtensionAPI) {
  let activeTui: ExtensionContext | undefined;
  let unpatch: (() => void) | undefined;
  // Oldest first; the newest toast sits at the bottom and earlier ones stack above it.
  const toasts: Toast[] = [];

  const layout = () => {
    toasts.forEach((toast, i) => {
      toast.options.margin.bottom = baseMargin + (toasts.length - 1 - i) * toastHeight;
    });
  };

  const dismissAll = () => {
    for (const toast of [...toasts]) toast.close();
  };

  const show = (ctx: ExtensionContext, request: ToastRequest): void => {
    if (ctx.mode !== "tui") return;
    const { message, title: rawTitle, key, tone = "info", durationMs = holdMs } = typeof request === "string" ? { message: request } : request;
    const text = clean(message);
    const title = rawTitle === undefined ? "" : clean(rawTitle);
    if (!text) return;

    // Same key: the old toast closes now, so the replacement takes its place at the bottom.
    if (key !== undefined) toasts.find((toast) => toast.key === key)?.close();
    while (toasts.length >= maxToasts) toasts[0]!.close();

    // The title sits in the top border as "╭─ Title ─…╮", which needs room for "╭─ " and " ─╮" around it.
    const contentWidth = Math.max(visibleWidth(text), title ? visibleWidth(title) + 2 : 0);
    const width = Math.min(maxWidth, contentWidth + 4);

    // The TUI keeps this object by reference and resolves it on every render, so
    // updating margin.bottom restacks the toast without recreating its overlay.
    const options: Toast["options"] = {
      anchor: "bottom-right",
      margin: { bottom: baseMargin, right: 0, left: 1 },
      width,
      maxHeight: toastHeight,
      nonCapturing: true,
      visible: (width, height) => {
        const index = toasts.findIndex((toast) => toast.options === options);
        const above = index < 0 ? 0 : toasts.length - 1 - index;
        return width >= 16 && height >= 11 + above * toastHeight;
      },
    };
    const unlist = () => {
      const index = toasts.indexOf(toast);
      if (index >= 0) toasts.splice(index, 1);
      layout();
    };
    // A toast closed before its overlay mounts is skipped when the factory runs.
    const toast: Toast = { options, key, close: unlist };
    toasts.push(toast);
    layout();

    let requestRender: (() => void) | undefined;
    void ctx.ui.custom<void>((tui, theme, _keys, done) => {
      let step = 0;
      let closed = false;
      let timer: ReturnType<typeof setTimeout>;
      requestRender = () => tui.requestRender();
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        unlist();
        done();
        tui.requestRender();
      };
      toast.close = close;
      if (!toasts.includes(toast)) {
        close();
        return { render: () => [], invalidate() {} };
      }

      const fade = () => {
        if (++step === fadeSteps) return close();
        tui.requestRender();
        timer = setTimeout(fade, fadeStepMs);
      };
      timer = setTimeout(fade, durationMs);
      // Restack the older toasts above this one.
      tui.requestRender();

      return {
        render(width) {
          if (width < 5) return [];
          const innerWidth = width - 4;
          const label = truncateToWidth(text, innerWidth);
          // Leave the cell background at the terminal default so terminal opacity still applies.
          const channel = theme.appearance === "light" ? 255 : 0;
          const fadeTarget = rgbColor(channel, channel, channel);
          const fade = step / fadeSteps;
          const fg = mixColors(theme.colors.text, fadeTarget, fade);
          const edge = mixColors(theme.colors[edgeToken[tone]], fadeTarget, fade);
          const frame = (line: string) => theme.style(line, { fg: edge });
          const titleFg = mixColors(theme.colors.accent, fadeTarget, fade);
          const titleText = title ? truncateToWidth(title, width - 5) : "";
          const top = titleText
            ? frame("╭─ ") + theme.style(titleText, { fg: titleFg }) + frame(` ${"─".repeat(width - visibleWidth(titleText) - 5)}╮`)
            : frame(`╭${"─".repeat(width - 2)}╮`);
          const padding = " ".repeat(innerWidth - visibleWidth(label));
          return [
            top,
            frame("│") + theme.style(` ${label}${padding} `, { fg }) + frame("│"),
            frame(`╰${"─".repeat(width - 2)}╯`),
          ];
        },
        invalidate() {},
        dispose: close,
      };
    }, { overlay: true, overlayOptions: options }).catch(() => {
      // Ephemeral notices can be dropped if an overlay is unavailable.
      unlist();
      requestRender?.();
    });
  };

  pi.on("session_start", (_event, ctx) => {
    dismissAll();
    unpatch?.();
    activeTui = ctx.mode === "tui" ? ctx : undefined;
    unpatch = activeTui ? patchStatus((message) => activeTui && show(activeTui, statusRequest(message))) : undefined;
  });
  pi.on("session_shutdown", () => {
    activeTui = undefined;
    unpatch?.();
    unpatch = undefined;
    dismissAll();
  });
  pi.events.on(toastChannel, (value) => {
    const request = parseRequest(value);
    if (activeTui && request !== undefined) show(activeTui, request);
  });
  pi.registerCommand("toast", {
    description: "Preview a transient notification: /toast [message]",
    handler: async (args) => pi.events.emit(toastChannel, args.trim() || "Toast preview"),
  });
}
