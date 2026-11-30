import { stripVTControlCharacters } from "node:util";

export const cleanText = (text: string): string => stripVTControlCharacters(text)
  .replace(/\r\n?/g, "\n")
  .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, (char) => char === "\n" ? "\n" : " ");
export const singleLine = (text: string): string => cleanText(text).replace(/\s+/gu, " ").trim();
export const previewLines = (text: string): string[] => cleanText(text.slice(-8_192)).split("\n")
  .map((line) => line.trim()).filter(Boolean).slice(-5).map((line) => line.slice(0, 512));
export const contentText = (value: unknown): string => Array.isArray(value)
  ? value.flatMap((part: unknown) => typeof part === "object" && part !== null && "type" in part && part.type === "text" &&
    "text" in part && typeof part.text === "string" ? [part.text] : []).join("\n")
  : typeof value === "string" ? value : "";
