import { inline, multiline, textOf } from "../lib/text.ts";

export const cleanText = (text: string): string => multiline(text);
export const singleLine = (text: string): string => inline(text);
export const previewLines = (text: string): string[] =>
  cleanText(text.slice(-8_192))
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .slice(-5)
    .map(line => line.slice(0, 512));
const isTextPart = (part: unknown): part is { readonly type: "text"; readonly text: string } =>
  typeof part === "object" && part !== null && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string";

export const contentText = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? textOf(value.filter(isTextPart), "\n") : "";
