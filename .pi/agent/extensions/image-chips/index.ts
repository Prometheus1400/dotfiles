import type { ExtensionAPI, Theme } from '@earendil-works/pi-coding-agent';
import { isKeyRelease, matchesKey, rgbColor, type EditorComponent, type TuiMainScreen } from '@earendil-works/pi-tui';
import { createImageChips } from './attachments.ts';
import { mountTranscriptImages } from './transcript.ts';

const pasteStart = '\x1b[200~';
const pasteEnd = '\x1b[201~';
const orange = { dark: rgbColor(255, 166, 87), light: rgbColor(163, 76, 0) };
const reloadKey = Symbol.for('kaleb.image-chips.reload');
const runtime = globalThis as typeof globalThis & {
  [reloadKey]?: { sessionId: string; chips: ReturnType<typeof createImageChips> };
};
type Composer = EditorComponent & {
  getCursor?(): { line: number; col: number };
  getMode?(): string;
};

function bindComposer(editor: Composer, chips: ReturnType<typeof createImageChips>, theme: Theme) {
  const insert = editor.insertTextAtCursor;
  const handle = editor.handleInput;
  const render = editor.render;
  const renderWithChips = (width: number) => {
    const lines = render.call(editor, width);
    if (!editor.getText().includes('[Image ')) return lines;
    const color = (label: string) => theme.style(label, { fg: orange[theme.appearance] });
    return lines.map((line) => chips.decorate(line, color));
  };
  editor.render = renderWithChips;
  const command = () => /^(?:!|\/[\w:-]+(?:\s|$))/.test(editor.getText().trimStart());
  const toChips = (text: string) => command() ? text : chips.paste(text);
  const insertWithChips: Composer['insertTextAtCursor'] = insert && ((text) => insert.call(editor, toChips(text)));
  if (insertWithChips) editor.insertTextAtCursor = insertWithChips;
  const handleWithChips = (data: string) => {
    if (data.startsWith(pasteStart) && data.endsWith(pasteEnd)) {
      handle.call(editor, pasteStart + toChips(data.slice(pasteStart.length, -pasteEnd.length)) + pasteEnd);
      return;
    }
    const mode = editor.getMode?.();
    if ((!mode || mode === 'insert') && !isKeyRelease(data)) {
      const backward = matchesKey(data, 'backspace');
      if (backward || matchesKey(data, 'delete')) {
        const cursor = editor.getCursor?.();
        const line = cursor && editor.getText().split('\n')[cursor.line];
        const chip = cursor && line !== undefined ? chips.deletion(line, cursor.col, backward) : undefined;
        if (cursor && chip) {
          for (let i = chip.start; i < cursor.col; i++) handle.call(editor, '\x7f');
          for (let i = cursor.col; i < chip.end; i++) handle.call(editor, '\x1b[3~');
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
  let chips = createImageChips();
  let theme: Theme | undefined;
  const unmountTranscript = mountTranscriptImages(() => theme);
  pi.on('session_shutdown', (event, ctx) => {
    unmountTranscript();
    if (event.reason === 'reload' && ctx.mode === 'tui') {
      runtime[reloadKey] = { sessionId: ctx.sessionManager.getSessionId(), chips };
    }
  });
  pi.on('session_start', (event, ctx) => {
    theme = ctx.mode === 'tui' ? ctx.ui.theme : undefined;
    const previous = runtime[reloadKey];
    if (previous?.sessionId !== ctx.sessionManager.getSessionId()) return;
    delete runtime[reloadKey];
    if (event.reason === 'reload') chips = previous.chips;
  });
  pi.on('resources_discover', (_event, ctx) => {
    if (ctx.mode !== 'tui') return;
    ctx.ui.setWidget('image-chips', (tui, theme) => {
      // Run after session_start so pi-vim (or Pi's default editor) is already mounted.
      const editor = (tui as Partial<Pick<TuiMainScreen, 'getFocusedComponent'>>).getFocusedComponent?.() as Composer | undefined;
      const unbind = typeof editor?.getText === 'function' && typeof editor.handleInput === 'function'
        ? bindComposer(editor, chips, theme) : undefined;
      return { render: () => [], invalidate() {}, dispose: () => unbind?.() };
    }, { placement: 'belowEditor' });
  });
  pi.on('input', async (event, ctx) => {
    if (event.source !== 'interactive' || !event.text.includes('[Image ')) return;
    try {
      const images = await chips.attachments(event.text);
      if (images.length) return { action: 'transform', text: event.text, images: [...(event.images ?? []), ...images] };
    } catch (error) {
      ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error');
      if (!ctx.ui.getEditorText()) ctx.ui.setEditorText(event.text);
      return { action: 'handled' };
    }
  });
}
