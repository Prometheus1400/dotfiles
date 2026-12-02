import { basename } from "node:path";
import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import {
  allocateImageId,
  colorToHex,
  getCapabilities,
  getCellDimensions,
  Markdown,
  renderImage,
  truncateToWidth,
  visibleWidth,
  type TUI,
} from "@earendil-works/pi-tui";
import { padEnd } from "../lib/layout.ts";
import { createBrowserRenderer, markdownHtml } from "./browser.ts";
import { errorMessage, oneLine, plain, type Document, type Renderer } from "./shared.ts";
import { paletteTokens, styleLabels, type ImageAppearance, type ImagePalette, type ImageStyle } from "./styles.ts";

export type ViewOptions = { mode: Renderer; zoom: number; style: ImageStyle };
const fixedAppearance = { cursor: { style: "cursor" }, paper: { style: "paper" } } as const;

export function createMarkdownView(tui: TUI, theme: Theme, initial: Document, options: () => ViewOptions, availableRows: () => number) {
  const markdown = new Markdown(plain(initial.source), 1, 0, getMarkdownTheme());
  const imageId = allocateImageId();
  let doc = initial;
  let browser: ReturnType<typeof createBrowserRenderer> | undefined;
  let closing: Promise<void> | undefined;
  let notice = "";
  let disposed = false;
  let hidden = false;
  let width = 0;
  let height = 0;
  let top = 0;
  let rows = 0;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let capturing = false;
  let lastKey = "";
  let html: { revision: number; appearance: ImageAppearance; value: string } | undefined;
  let styled: { appearance: Extract<ImageAppearance, { light: boolean }>; colors?: Theme["colors"] } | undefined;
  let frame: { width: number; viewport: string; zoom: number; sequence: string; rows: number } | undefined;
  let failure: { message: string; doc?: number; viewport?: string } | undefined;

  const request = () => {
    if (!disposed) tui.requestRender();
  };
  const graphics = () => getCapabilities().images === "kitty";
  const imageAppearance = (): ImageAppearance => {
    const { style } = options();
    if (style === "cursor" || style === "paper") return fixedAppearance[style];
    const light = theme.appearance === "light";
    const colors = style === "pi" ? theme.colors : undefined;
    if (styled && styled.appearance.style === style && styled.appearance.light === light && styled.colors === colors)
      return styled.appearance;
    const appearance: NonNullable<typeof styled>["appearance"] = colors
      ? {
          style: "pi",
          light,
          palette: Object.fromEntries(
            Object.entries(paletteTokens).map(([key, token]) => [key, colorToHex(colors[token])]),
          ) as ImagePalette,
        }
      : { style: "classic", light };
    styled = { appearance, colors };
    return appearance;
  };
  const viewportKey = () => {
    const { widthPx, heightPx } = getCellDimensions();
    return `${width * widthPx}:${height * heightPx}`;
  };
  const problem = () =>
    failure &&
    (failure.doc === undefined || failure.doc === revision) &&
    (failure.viewport === undefined || failure.viewport === viewportKey())
      ? failure.message
      : undefined;
  const useImage = () => options().mode === "image" && graphics() && !problem();
  const clampTop = (offset: number) => Math.max(0, Math.min(offset, Math.max(0, rows - height)));
  const ruler = (text: string, bottom = false) => {
    const inner = Math.max(0, width - 2);
    const label = truncateToWidth(` ${text} `, inner - 1);
    const start = bottom ? "╰" : "╭",
      end = bottom ? "╯" : "╮";
    return (
      theme.fg("borderMuted", `${start}─`) + label + theme.fg("borderMuted", "─".repeat(Math.max(0, inner - 1 - visibleWidth(label))) + end)
    );
  };
  const textRow = (text: string) => {
    const inner = Math.max(0, width - 2);
    const clipped = truncateToWidth(text, inner);
    return theme.fg("borderMuted", "│") + theme.bg("customMessageBg", padEnd(clipped, inner)) + theme.fg("borderMuted", "│");
  };
  const captureKey = (rev: number, viewport: string, zoom: number, offset: number) => [rev, viewport, zoom, offset].join(":");

  function schedule() {
    if (disposed || hidden || !useImage() || width < 3 || !height || capturing || timer !== undefined) return;
    if (html?.appearance === imageAppearance() && lastKey === captureKey(revision, viewportKey(), options().zoom, top)) return;
    timer = setTimeout(() => {
      timer = undefined;
      void capture();
    }, 25);
  }

  async function capture() {
    if (disposed || hidden || !useImage() || width < 3 || !height) return;
    const { widthPx, heightPx } = getCellDimensions();
    const w = width,
      h = height,
      offset = top,
      rev = revision,
      appearance = imageAppearance();
    const viewport = viewportKey(),
      { zoom } = options();
    const isCurrent = () =>
      !disposed &&
      !hidden &&
      useImage() &&
      rev === revision &&
      appearance === imageAppearance() &&
      zoom === options().zoom &&
      offset === top &&
      w === width &&
      h === height &&
      viewport === viewportKey();
    // Box-drawing strokes are centered in their cells; keep those cells outside the image.
    const innerWidth = w - 2;
    const pixelWidth = innerWidth * widthPx,
      pixelHeight = h * heightPx;
    if (pixelWidth > 8192 || pixelHeight > 4096) {
      failure = { message: "Preview viewport is too large for an image", viewport };
      request();
      return;
    }
    capturing = true;
    let renderingHtml = true;
    try {
      if (html?.revision !== rev || html.appearance !== appearance) {
        lastKey = "";
        html = { revision: rev, appearance, value: await markdownHtml(doc.source, appearance) };
      }
      if (!isCurrent()) return;
      renderingHtml = false;
      const active = (browser ??= createBrowserRenderer());
      const screenshot = await active.capture(html.value, pixelWidth, pixelHeight, heightPx, offset, zoom, frame?.zoom);
      if (!isCurrent()) return;
      const image = renderImage(
        screenshot.png,
        { widthPx: pixelWidth, heightPx: screenshot.visibleRows * heightPx },
        { imageId, maxWidthCells: innerWidth, maxHeightCells: h, moveCursor: false },
      );
      if (!image) return;
      rows = screenshot.rows;
      top = screenshot.offset;
      failure = undefined;
      frame = { width: w, viewport, zoom, sequence: image.sequence, rows: image.rows };
      lastKey = captureKey(rev, viewport, zoom, top);
      request();
    } catch (error) {
      if (!renderingHtml) {
        closing = browser?.close();
        browser = undefined;
      }
      if (isCurrent()) {
        failure = { message: errorMessage(error), ...(renderingHtml ? { doc: rev } : {}) };
        request();
      }
    } finally {
      capturing = false;
      schedule();
    }
  }

  const imageRows = (image: NonNullable<typeof frame>) => {
    const side = theme.fg("borderMuted", "│");
    const space = " ".repeat(image.width - 2);
    const rail = side + space + side;
    const offset = image.rows - 1;
    const body = Array<string>(offset).fill(rail);
    if (tui.mode !== "regular") return [side + image.sequence + space + side, ...body];
    // Draw both rails before placing the image. In regular mode, wait until
    // its last row has scrolled into view, then move back to its top-left cell.
    const up = offset ? `\x1b[${offset}A` : "";
    const down = offset ? `\x1b[${offset}B` : "";
    return [...body, `${rail}\x1b[${image.width - 1}D${up}${image.sequence}${down}`];
  };

  const component = {
    render(columns: number): string[] {
      if (disposed || hidden) return [];
      const available = availableRows();
      width = columns;
      height = Math.max(0, available - 2);
      if (!available || width < 3) return [];
      const renderLabel = useImage() ? "" : theme.fg("muted", " · Text");
      const { mode, style, zoom } = options();
      const header = ruler(theme.fg("accent", theme.bold(oneLine(basename(doc.label)))) + renderLabel);
      if (available === 1) return [header];
      const detail = notice || (mode === "image" ? problem() : undefined);
      const body: string[] = [];
      if (useImage()) {
        if (frame?.width === width && frame.viewport === viewportKey()) body.push(...imageRows(frame));
        else if (height) body.push(textRow(theme.fg("muted", " Rendering preview…")));
        schedule();
      } else {
        const text = markdown.render(width - 2);
        rows = text.length;
        top = clampTop(top);
        for (const row of text.slice(top, top + height)) body.push(textRow(row));
      }
      const max = Math.max(0, rows - height);
      const position = max ? ` · ${top === 0 ? "Top" : top === max ? "End" : `${Math.round((top / max) * 100)}%`}` : "";
      const hints = useImage() ? ` · Zoom ${zoom}%${style === "classic" ? "" : ` · ${styleLabels[style]}`}` : "";
      const paging = tui.mode === "fullscreen" ? "Alt+PgUp/PgDn" : "PgUp/PgDn";
      const help = detail ? theme.fg("warning", detail) : theme.fg("muted", `Ctrl+U/D half page · ${paging} page${position}${hints}`);
      return [header, ...body, ruler(help, true)];
    },
    invalidate() {
      markdown.invalidate();
    },
  };

  return {
    component,
    show(next: Document) {
      const changedFile = doc.path !== next.path;
      if (!notice && !changedFile && doc.source === next.source) return;
      notice = "";
      if (changedFile || doc.source !== next.source) {
        doc = next;
        revision++;
        markdown.setText(plain(next.source));
        if (changedFile) {
          top = rows = 0;
          frame = undefined;
          failure = undefined;
        }
      }
      request();
    },
    setNotice(message: string) {
      notice = message;
      request();
    },
    resetRenderer() {
      failure = undefined;
      lastKey = "";
      request();
    },
    setHidden(value: boolean) {
      hidden = value;
      if (value && timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
    canScroll: () => !hidden && height > 0 && rows > height,
    scroll(direction: -1 | 1, unit: "lines" | "half" | "page") {
      const distance = unit === "lines" ? 3 : Math.max(1, unit === "half" ? Math.floor(height / 2) : height - 1);
      const next = clampTop(top + direction * distance);
      if (next !== top) {
        top = next;
        request();
      }
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      return (closing = browser?.close() ?? closing);
    },
  };
}
