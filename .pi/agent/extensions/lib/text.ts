import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

// C0/C1 controls, plus bidi marks, embeddings, overrides, and isolates that can reorder what a row shows.
const unsafe = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** One display row: terminal sequences removed, controls and bidi characters as spaces, whitespace collapsed, trimmed. */
export const inline = (text: unknown): string =>
  typeof text === "string" ? stripTerminalSequences(text).replace(unsafe, " ").replace(/\s+/gu, " ").trim() : "";

/** Display text that keeps its line breaks: CRLF normalized, tabs as `tabWidth` spaces, other controls as spaces. */
export const multiline = (text: unknown, tabWidth = 4): string =>
  typeof text === "string"
    ? stripTerminalSequences(text)
        .replace(/\r\n?/g, "\n")
        .replace(/\t/g, " ".repeat(tabWidth))
        .replace(unsafe, char => (char === "\n" ? "\n" : " "))
    : "";

type Content = string | readonly (TextContent | ImageContent | { readonly type: string })[];

/** The text parts of message content, joined with `separator`. */
export const textOf = (content: Content, separator = ""): string =>
  typeof content === "string"
    ? content
    : content.flatMap(part => (part.type === "text" && "text" in part && typeof part.text === "string" ? [part.text] : [])).join(separator);
