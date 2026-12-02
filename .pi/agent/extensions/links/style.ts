import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { publishComposerDecorator } from "../composer/api.ts";
import { installUserMessageLinks } from "./transcript.ts";

// Escapes Pi or other decorators put in rendered rows: SGR styles, cursor markers (APC), and hyperlinks (OSC).
const escape = /\x1b\[[0-9;:]*m|\x1b_[^\x07]*\x07|\x1b\][^\x07]*(?:\x07|\x1b\\)/y;
const sgr = /\x1b\[[0-9;:]*m/g;
const urlChars = String.raw`[A-Za-z0-9\-._~:/?#\[\]@!$&()*+,;=%]`;
const url = new RegExp(String.raw`https?://${urlChars}+`, "g");
const continuation = new RegExp(`^${urlChars}+`);
const trailing = /[.,;:!?)\]]+$/;

type Range = readonly [start: number, end: number];

/** Visible text of a rendered row, with the source index of each visible code unit. */
const visible = (line: string) => {
  let text = "";
  const at: number[] = [];
  for (let i = 0; i < line.length;) {
    escape.lastIndex = i;
    const match = escape.exec(line);
    if (match) {
      i += match[0].length;
      continue;
    }
    at.push(i);
    text += line[i++];
  }
  return { text, at };
};

const paint = (line: string, at: readonly number[], ranges: readonly Range[], open: string, close: string) => {
  let out = "";
  let pos = 0;
  for (const [start, end] of ranges) {
    const from = at[start];
    const last = at[end - 1];
    if (from === undefined || last === undefined) continue;
    const to = last + 1;
    // Re-open after any style change inside the link, such as the cursor or a Vim selection.
    out += line.slice(pos, from) + open + line.slice(from, to).replace(sgr, code => code + open) + close;
    pos = to;
  }
  return out + line.slice(pos);
};

/**
 * Styles URLs in rendered composer rows. A URL that fills a row to the editor's hard-wrap column continues on the
 * next row, so it stays styled across the break.
 */
export function decorateLinks(lines: readonly string[], width: number, open: string, close: string): string[] {
  let carry = false;
  return lines.map(line => {
    const { text, at } = visible(line);
    const content = text.trimEnd();
    const full = visibleWidth(content) >= width - 1;
    const ranges: Range[] = [];
    let next = false;
    const add = (start: number, token: string) => {
      const wraps = full && start + token.length === content.length;
      const length = wraps ? token.length : token.replace(trailing, "").length;
      if (length > 0) ranges.push([start, start + length]);
      next ||= wraps;
    };
    let covered = 0;
    if (carry) {
      const token = continuation.exec(text)?.[0];
      if (token) {
        add(0, token);
        covered = token.length;
      }
    }
    for (const match of text.matchAll(url)) {
      if (match.index >= covered) add(match.index, match[0]);
    }
    carry = next;
    return ranges.length ? paint(line, at, ranges, open, close) : line;
  });
}

const underline = "\x1b[4m";
const reset = "\x1b[24m\x1b[39m";

/** Shows URLs in the composer and in sent user messages the way the transcript shows links: link color, underlined. */
export function registerLinkStyle(pi: ExtensionAPI): void {
  installUserMessageLinks();
  publishComposerDecorator(pi, {
    id: "composer-links",
    order: 25,
    attach(editor, ctx) {
      const render = editor.render;
      const renderWithLinks: typeof render = width => {
        const lines = render.call(editor, width);
        if (!editor.getText().includes("://")) return lines;
        return decorateLinks(lines, width, ctx.ui.theme.getFgAnsi("mdLink") + underline, reset);
      };
      editor.render = renderWithLinks;
      return () => {
        if (editor.render === renderWithLinks) editor.render = render;
      };
    },
  });
}
