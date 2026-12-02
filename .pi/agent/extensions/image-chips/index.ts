import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, rgbColor } from "@earendil-works/pi-tui";
import { publishComposerDecorator } from "../composer/api.ts";
import type { Composer } from "../composer/focus.ts";
import { defaults, group, int, readSettings, section, type Config } from "../lib/settings.ts";
import { createImageChips } from "./attachments.ts";
import { compactImageLabels } from "./markdown.ts";
import { mountTranscriptImages } from "./transcript.ts";

const pasteStart = "\x1b[200~";
const pasteEnd = "\x1b[201~";
const orange = { dark: rgbColor(255, 166, 87), light: rgbColor(163, 76, 0) };
const reloadKey = Symbol.for("kaleb.image-chips.reload");
const runtime = globalThis as typeof globalThis & {
  // Written by whichever version ran before the reload, so every field is checked before use.
  [reloadKey]?: Partial<{ sessionId: string; chips: ReturnType<typeof createImageChips>; limits: Config<typeof settings> }>;
};

export const settings = section(
  "imageChips",
  group({
    maxTotalMiB: int(20, "Maximum combined image attachment size in MiB", { min: 1 }),
    maxAttachments: int(10, "Maximum number of image attachments per prompt", { min: 1 }),
  }),
);
function bindComposer(editor: Composer, chips: ReturnType<typeof createImageChips>, getTheme: () => Theme) {
  const insert = editor.insertTextAtCursor;
  const handle = editor.handleInput;
  const render = editor.render;
  const renderWithChips = (width: number) => {
    const lines = render.call(editor, width);
    if (!editor.getText().includes("[Image ")) return lines;
    const theme = getTheme();
    const color = (label: string) => theme.style(label, { fg: orange[theme.appearance] });
    return lines.map(line => chips.decorate(line, color));
  };
  editor.render = renderWithChips;
  const command = () => /^(?:!|\/[\w:-]+(?:\s|$))/.test(editor.getText().trimStart());
  const toChips = (text: string) => (command() ? text : chips.paste(text));
  const insertWithChips: Composer["insertTextAtCursor"] = insert && (text => insert.call(editor, toChips(text)));
  if (insertWithChips) editor.insertTextAtCursor = insertWithChips;
  const handleWithChips = (data: string) => {
    if (data.startsWith(pasteStart) && data.endsWith(pasteEnd)) {
      handle.call(editor, pasteStart + toChips(data.slice(pasteStart.length, -pasteEnd.length)) + pasteEnd);
      return;
    }
    const mode = editor.getMode?.();
    if ((!mode || mode === "insert") && !isKeyRelease(data)) {
      const backward = matchesKey(data, "backspace");
      if (backward || matchesKey(data, "delete")) {
        const cursor = editor.getCursor?.();
        const line = cursor && editor.getText().split("\n")[cursor.line];
        const chip = cursor && line !== undefined ? chips.deletion(line, cursor.col, backward) : undefined;
        if (cursor && chip) {
          for (let i = chip.start; i < cursor.col; i++) handle.call(editor, "\x7f");
          for (let i = cursor.col; i < chip.end; i++) handle.call(editor, "\x1b[3~");
          return;
        }
      }
    }
    handle.call(editor, data);
  };
  editor.handleInput = handleWithChips;
  return () => {
    if (editor.render === renderWithChips) editor.render = render;
    if (editor.handleInput === handleWithChips) editor.handleInput = handle;
    if (insertWithChips && editor.insertTextAtCursor === insertWithChips) editor.insertTextAtCursor = insert;
  };
}

export default function imageChips(pi: ExtensionAPI) {
  let limits = defaults(settings);
  let chips = createImageChips(limits);
  let getTheme: (() => Theme) | undefined;
  const unmountTranscript = mountTranscriptImages(() => getTheme?.());
  pi.registerMarkdownTransformer(
    markdown => {
      const theme = getTheme?.();
      return compactImageLabels(markdown, label => (theme ? theme.fg("mdCode", label) + theme.getFgAnsi("userMessageText") : label));
    },
    { messageTypes: ["user"] },
  );
  pi.on("session_shutdown", (event, ctx) => {
    unmountTranscript();
    if (event.reason === "reload" && ctx.mode === "tui") {
      runtime[reloadKey] = { sessionId: ctx.sessionManager.getSessionId(), chips, limits };
    }
  });
  pi.on("session_start", (event, ctx) => {
    const configuredLimits = readSettings(pi, settings, ctx);
    getTheme = ctx.mode === "tui" ? () => ctx.ui.theme : undefined;
    const previous = runtime[reloadKey];
    if (previous?.sessionId === ctx.sessionManager.getSessionId()) {
      delete runtime[reloadKey];
      if (event.reason === "reload" && previous.chips && typeof previous.limits === "object" && previous.limits) {
        limits = previous.limits;
        Object.assign(limits, configuredLimits);
        chips = previous.chips;
        return;
      }
    }
    Object.assign(limits, configuredLimits);
  });
  publishComposerDecorator(pi, {
    id: "image-chips",
    order: 30,
    attach: (editor, ctx) => bindComposer(editor, chips, () => ctx.ui.theme),
  });
  pi.on("input", async (event, ctx) => {
    if (event.source !== "interactive" || !event.text.includes("[Image ")) return;
    try {
      const images = await chips.attachments(event.text);
      if (images.length) return { action: "transform", text: event.text, images: [...(event.images ?? []), ...images] };
    } catch (error) {
      ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      if (!ctx.ui.getEditorText()) ctx.ui.setEditorText(event.text);
      return { action: "handled" };
    }
  });
}
