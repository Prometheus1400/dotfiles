import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { publishComposerDecorator } from "./api.ts";
import type { ComposerConfig } from "./config.ts";

const RESET_BG = "\x1b[49m";
const RESET = /\x1b\[(?:0|49)?m/g;
// Pi can insert zero-width cursor markers before or between the prefix characters.
const SHELL_PREFIX = /^((?:\s|\x1b_pi:(?:c|\/?fc)\x07)*)(!(?:(?:\x1b_pi:(?:c|\/?fc)\x07)*!)?)/;

export function registerPanel(pi: ExtensionAPI, config: () => ComposerConfig["panel"]) {
  publishComposerDecorator(pi, {
    id: "dim-composer",
    order: 10,
    attach(editor, ctx) {
      // Pi renders the input rows between two borders, then appends completions.
      const state = editor as typeof editor & {
        renderedVisibleLineCount?: number;
        scrollOffset?: number;
      };
      const render = editor.render;
      const renderPanel: typeof render = width => {
        const source = render.call(editor, width);
        const count = state.renderedVisibleLineCount;
        if (!count || source.length < count + 2) return source;

        const th = ctx.ui.theme;
        const bg = th.getBgAnsi("userMessageBg");
        const panel = (line: string) => bg + line.replace(RESET, reset => reset + bg) + RESET_BG;
        const padding = panel(" ".repeat(width));
        const input = config().shellHints ? editor.getText().trimStart() : "";
        const local = input.startsWith("!!");
        const hint = local ? "local shell" : input.startsWith("!") ? "shell" : "";
        const label = truncateToWidth(hint, Math.max(0, width - 1));
        const bottom = label
          ? panel(" ".repeat(width - visibleWidth(label) - 1) + th.fg(local ? "accent" : "bashMode", label) + " ")
          : padding;
        const rows = source.slice(1, count + 1);
        if (hint && state.scrollOffset === 0) {
          const first = rows[0];
          if (first !== undefined) {
            rows[0] = first.replace(SHELL_PREFIX, (_, leading, prefix) => leading + th.fg("bashMode", prefix));
          }
        }
        const body = rows.map(panel);
        return [padding, ...body, bottom, ...source.slice(count + 2), ""];
      };
      editor.render = renderPanel;
      return () => {
        if (editor.render === renderPanel) editor.render = render;
      };
    },
  });
}
