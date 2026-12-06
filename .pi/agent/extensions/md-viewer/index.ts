import { homedir } from "node:os";
import { relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter, Input, truncateToWidth } from "@earendil-works/pi-tui";
import { openWidget } from "./widget.ts";
import { errorMessage, isMarkdown, oneLine, readDocument, type Renderer } from "./shared.ts";
import { imageStyles, styleLabels, type ImageStyle } from "./styles.ts";
import { successfulMutations } from "../lib/session.ts";
import { moveSelection, windowStart } from "../lib/list.ts";
import { readSettings } from "../lib/settings.ts";
import { settings, type ViewerSettings } from "./settings.ts";

const toPath = (cwd: string, input: string) => resolve(cwd, input.replace(/^~(?=\/)/, homedir));

function recentMarkdown(ctx: ExtensionContext) {
  const recent = new Set<string>();
  for (const { path: raw } of successfulMutations(ctx.sessionManager.getBranch())) {
    if (!isMarkdown(raw)) continue;
    const path = toPath(ctx.cwd, raw);
    recent.delete(path);
    recent.add(path);
  }
  return [...recent].reverse();
}

async function pickFile(pi: ExtensionAPI, ctx: ExtensionContext, isCurrent: () => boolean, lastPath?: string) {
  const result = await pi
    .exec("rg", ["--files", "-0", "--iglob", "*.{md,markdown,mdown,mkd}", "--glob", "!node_modules", "--glob", "!Library"], {
      cwd: ctx.cwd,
      timeout: 2_000,
      maxBuffer: 2 * 1024 * 1024,
    })
    .catch(() => undefined);
  if (!isCurrent()) return undefined;
  const listed = (result?.stdout ?? "").split("\0").slice(0, -1).filter(Boolean).slice(0, 5000).sort();
  const paths = [...new Set([...(lastPath ? [lastPath] : []), ...recentMarkdown(ctx), ...listed.map(path => toPath(ctx.cwd, path))])];
  const files = paths.map(path => ({ path, label: oneLine(relative(ctx.cwd, path)) }));
  return ctx.ui.custom<string | undefined>(
    (tui, theme, keys, done) => {
      const input = new Input({ prompt: "> ", placeholder: "Filter files or type a path" });
      let choices = files;
      let selected = 0;
      const rows = () => Math.max(1, Math.min(9, Math.floor(tui.terminal.rows / 3) - 3));
      return {
        get focused() {
          return input.focused;
        },
        set focused(value: boolean) {
          input.focused = value;
        },
        render(width: number) {
          const start = windowStart(selected, choices.length, rows());
          const hits = choices.slice(start, start + rows());
          return [
            truncateToWidth(theme.fg("accent", theme.bold(" Open Markdown")), width),
            ...input.render(width),
            ...(hits.length === 0
              ? [truncateToWidth(theme.fg("dim", " No matches · Enter opens the typed path"), width)]
              : hits.map((file, i) => {
                  const current = i + start === selected;
                  return truncateToWidth(theme.fg(current ? "accent" : "text", `${current ? " › " : "   "}${file.label}`), width);
                })),
          ];
        },
        handleInput(data: string) {
          if (keys.matches(data, "tui.select.cancel")) return done(undefined);
          if (keys.matches(data, "tui.select.confirm")) {
            const typed = input.getValue().trim();
            return done(typed.startsWith("/") || typed.startsWith("~/") ? typed : choices[selected]?.path || typed || undefined);
          }
          if (keys.matches(data, "tui.select.up")) selected = moveSelection(selected, -1, choices.length);
          else if (keys.matches(data, "tui.select.down")) selected = moveSelection(selected, 1, choices.length);
          else {
            const previous = input.getValue();
            input.handleInput(data);
            if (previous !== input.getValue()) {
              const query = input.getValue().trim();
              choices = query ? fuzzyFilter(files, query, file => file.label) : files;
              selected = 0;
            }
          }
          tui.requestRender();
        },
        invalidate() {
          input.invalidate();
        },
      };
    },
    { blocked: { kind: "question", message: "Open Markdown" } },
  );
}

export default function (pi: ExtensionAPI) {
  let widget: ReturnType<typeof openWidget>;
  let lastPath: string | undefined;
  let config: ViewerSettings = readSettings(pi, settings);
  let renderer: Renderer = config.mode;
  let zoom = config.zoomPercent;
  let style: ImageStyle = config.style;
  let command = 0;

  pi.on("session_start", (_event, ctx) => {
    config = readSettings(pi, settings, ctx);
    renderer = config.mode;
    zoom = config.zoomPercent;
    style = config.style;
  });

  pi.on("session_shutdown", async () => {
    command++;
    await widget?.close();
  });
  pi.on("before_agent_start", event => {
    if (!widget?.open || event.messageType !== "user") return;
    return {
      message: {
        customType: "md-viewer",
        content: `The user is viewing Markdown file ${JSON.stringify(widget.path)} in Pi. This is the active document for references like “this document”.`,
        display: false,
      },
    };
  });

  pi.registerCommand("md", {
    description: "Toggle the Markdown viewer; /md <path>, pick, image, text, style, zoom, or close",
    getArgumentCompletions: prefix => {
      const arg = prefix.trimStart();
      const stylePrefix = /^style\s+(.*)$/.exec(arg);
      const style = stylePrefix?.[1];
      if (style !== undefined)
        return imageStyles.filter(name => name.startsWith(style.toLowerCase())).map(name => ({ value: `style ${name}`, label: name }));
      return [
        { value: "pick", description: "Choose a Markdown file" },
        { value: "image", description: "Use the image renderer" },
        { value: "text", description: "Use the text renderer" },
        { value: "style", description: "Choose an image style" },
        { value: "zoom", description: "Set image zoom (60–200%)" },
        { value: "close", description: "Close the viewer" },
      ]
        .filter(action => action.value.startsWith(arg))
        .map(action => ({ ...action, label: action.value }));
    },
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui") return;
      const current = ++command;
      const arg = args.trim();
      if (arg === "close" || (!arg && widget?.open)) {
        const closing = widget?.close({ keepComposerDocked: true });
        widget = undefined;
        await closing;
        return;
      }
      if (/^style(?:\s|$)/.test(arg)) {
        const name = arg.slice(5).trim().toLowerCase();
        let next: ImageStyle | undefined;
        if (name) {
          next = imageStyles.find(option => name === option || name === styleLabels[option].toLowerCase());
          if (!next) {
            const message = `Use /md style ${imageStyles.join(" | ")}`;
            if (widget?.open) widget.setNotice(message);
            else ctx.ui.notify(message, "info");
            return;
          }
        } else {
          const styles = [style, ...imageStyles.filter(option => option !== style)];
          const covered = widget?.open ? widget : undefined;
          covered?.setHidden(true);
          try {
            const selection = await ctx.ui.select(
              `Markdown image style · ${styleLabels[style]}`,
              styles.map(option => styleLabels[option]),
            );
            next = styles.find(option => selection === styleLabels[option]);
          } finally {
            if (covered?.open) covered.setHidden(false);
          }
        }
        if (!next || current !== command) return;
        style = next;
        if (widget?.open) {
          widget.setNotice("");
          widget.resetRenderer();
        }
        return;
      }
      if (/^zoom(?:\s|$)/.test(arg)) {
        const amount = /^(\d+)%?$/.exec(arg.slice(4).trim());
        const next = amount ? Number(amount[1]) : NaN;
        if (next < 60 || next > 200 || !Number.isFinite(next)) {
          const message = `Image zoom: ${zoom}% · use /md zoom 125 (60–200)`;
          if (widget?.open) widget.setNotice(message);
          else ctx.ui.notify(message, "info");
          return;
        }
        zoom = next;
        if (widget?.open) widget.setNotice("");
        return;
      }
      if (arg === "image" || arg === "text") {
        renderer = arg;
        if (widget?.open) {
          widget.resetRenderer();
          return;
        }
      }
      const implicitPath = !arg || arg === "image" || arg === "text";
      const needsPicker = arg === "pick" || (implicitPath && !lastPath);
      const covered = needsPicker && widget?.open ? widget : undefined;
      covered?.setHidden(true);
      try {
        const pathArg = needsPicker ? await pickFile(pi, ctx, () => current === command, lastPath) : implicitPath ? lastPath : arg;
        if (!pathArg || current !== command) return;
        const next = await readDocument(ctx.cwd, toPath(ctx.cwd, pathArg));
        if (current !== command) return;
        if (widget?.open) widget.show(next);
        else widget = openWidget(ctx, next, () => ({ mode: renderer, zoom, style }), config.maxColumns, config.watchIntervalMs);
        if (widget?.open) lastPath = next.path;
      } catch (error) {
        if (current !== command) return;
        const message = `Cannot open Markdown: ${errorMessage(error)}`;
        if (widget?.open) widget.setNotice(message);
        else ctx.ui.notify(message, "error");
      } finally {
        if (covered?.open) covered.setHidden(false);
      }
    },
  });
}
