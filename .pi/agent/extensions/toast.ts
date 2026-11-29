import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mixColors, rgbColor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const holdMs = 2_200;
const fadeStepMs = 100;
const fadeSteps = 5;

export default function (pi: ExtensionAPI) {
  let activeTui: ExtensionContext | undefined;
  let dismiss: (() => void) | undefined;

  const show = (ctx: ExtensionContext, message: string): void => {
    if (ctx.mode !== "tui") return;
    const text = message.replace(/\s+/gu, " ").replace(/\p{Cc}/gu, "").trim();
    if (!text) return;
    dismiss?.();

    void ctx.ui.custom<void>((tui, theme, _keys, done) => {
      let step = 0;
      let closed = false;
      let timer: ReturnType<typeof setTimeout>;
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        if (dismiss === close) dismiss = undefined;
        done();
      };
      dismiss = close;

      const fade = () => {
        if (++step === fadeSteps) return close();
        tui.requestRender();
        timer = setTimeout(fade, fadeStepMs);
      };
      timer = setTimeout(fade, holdMs);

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
          const edge = mixColors(theme.colors.borderMuted, fadeTarget, fade);
          const frame = (line: string) => theme.style(line, { fg: edge });
          const rule = "─".repeat(width - 2);
          const padding = " ".repeat(innerWidth - visibleWidth(label));
          return [
            frame(`╭${rule}╮`),
            frame("│") + theme.style(` ${label}${padding} `, { fg }) + frame("│"),
            frame(`╰${rule}╯`),
          ];
        },
        invalidate() {},
        dispose: close,
      };
    }, {
      overlay: true,
      overlayOptions: {
        anchor: "bottom-right",
        margin: { bottom: 5, right: 1, left: 1 },
        width: Math.min(44, visibleWidth(text) + 4),
        maxHeight: 3,
        nonCapturing: true,
        visible: (width, height) => width >= 16 && height >= 11,
      },
    }).catch(() => {
      // Ephemeral notices can be dropped if an overlay is unavailable.
    });
  };

  pi.on("session_start", (_event, ctx) => {
    dismiss?.();
    activeTui = ctx.mode === "tui" ? ctx : undefined;
  });
  pi.on("session_shutdown", () => {
    activeTui = undefined;
    dismiss?.();
  });
  pi.events.on("toast:show", (message) => {
    if (activeTui && typeof message === "string") show(activeTui, message);
  });
  pi.registerCommand("toast", {
    description: "Preview a transient notification: /toast [message]",
    handler: async (args) => pi.events.emit("toast:show", args.trim() || "Toast preview"),
  });
}
