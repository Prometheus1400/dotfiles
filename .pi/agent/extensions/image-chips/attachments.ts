import { constants, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import type { ImageContent } from "@earendil-works/pi-ai";

const chipPattern = () => /\[Image ([1-9]\d*)\]/g;
// Pi can insert cursor markers or Vim selection styles between the displayed characters.
const decoration = String.raw`(?:\x1b\[[0-9;:]*m|\x1b_pi:(?:c|/?fc)\x07)*`;
const paintedChip = new RegExp(
  String.raw`\[` + decoration + [..."Image "].join(decoration) + decoration + String.raw`([1-9](?:${decoration}\d)*)${decoration}\]`,
  "g",
);
const decorations = new RegExp(decoration, "g");
const extension = /\.(png|jpe?g|gif|webp)$/i;

export type ImageChipLimits = { maxTotalMiB: number; maxAttachments: number };

const pathCandidates = (value: string) => {
  const trimmed = value.trim();
  const unquoted = /^(?:'(.*)'|"(.*)")$/.exec(trimmed);
  return [trimmed, unquoted?.[1] ?? unquoted?.[2] ?? trimmed.replace(/\\([\s'"\\()[\]{}])/g, "$1")];
};

export const imagePath = (value: string): string | undefined => {
  if (!value || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return;
  for (const candidate of pathCandidates(value)) {
    const absolute = candidate.startsWith("~/") ? resolve(homedir(), candidate.slice(2)) : candidate;
    if (!isAbsolute(absolute) || !extension.test(absolute)) continue;
    try {
      if (statSync(absolute).isFile()) return absolute;
    } catch {
      /* Leave ordinary text and unavailable paths unchanged. */
    }
  }
};

const mime = (bytes: Buffer) => {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.toString("ascii", 12, 16) === "IHDR")
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a") return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
};

async function loadImage(path: string, budget: number, maxTotalMiB: number) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0) throw new Error("not a regular image file");
    if (info.size > budget) throw new Error(`image attachments exceed ${maxTotalMiB} MiB in total`);
    const bytes = Buffer.allocUnsafe(info.size);
    let filled = 0;
    while (filled < bytes.length) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
      if (bytesRead === 0) throw new Error("file changed while reading");
      filled += bytesRead;
    }
    const mimeType = mime(bytes);
    if (!mimeType) throw new Error("not a supported PNG, JPEG, GIF, or WebP image");
    return { bytes, mimeType };
  } finally {
    await handle.close();
  }
}

export function createImageChips(limits: ImageChipLimits) {
  const files = new Map<number, string>();
  let next = 1;
  const references = (text: string) =>
    [...text.matchAll(chipPattern())].flatMap(match => {
      const id = Number(match[1]);
      const path = files.get(id);
      return path === undefined ? [] : [{ id, path, start: match.index, end: match.index + match[0].length }];
    });
  return {
    decorate(line: string, color: (label: string) => string) {
      if (!files.size) return line;
      return line.replace(paintedChip, (label, id: string) => (files.has(Number(id.replace(decorations, ""))) ? color(label) : label));
    },
    paste(text: string) {
      const trimmed = text.trim();
      const lines = trimmed.split(/\r\n|\r|\n/);
      if (lines.length > limits.maxAttachments || trimmed.length > limits.maxAttachments * 4096) return text;
      const paths = lines.map(imagePath);
      if (!paths.every((path): path is string => path !== undefined)) return text;
      const labels = paths.map(path => {
        const id = next++;
        files.set(id, path);
        return `[Image ${id}]`;
      });
      const start = text.indexOf(trimmed);
      return text.slice(0, start) + labels.join(" ") + text.slice(start + trimmed.length);
    },
    deletion(line: string, column: number, backward: boolean) {
      return references(line).find(({ start, end }) => (backward ? start < column && column <= end : start <= column && column < end));
    },
    async attachments(text: string) {
      const attachments: ImageContent[] = [];
      const seen = new Set<number>();
      let budget = limits.maxTotalMiB * 1024 * 1024;
      for (const { id, path } of references(text)) {
        if (seen.has(id)) continue;
        if (seen.size >= limits.maxAttachments) {
          const noun = limits.maxAttachments === 1 ? "attachment" : "attachments";
          throw new Error(`At most ${limits.maxAttachments} image ${noun} per prompt`);
        }
        seen.add(id);
        try {
          const { bytes, mimeType } = await loadImage(path, budget, limits.maxTotalMiB);
          budget -= bytes.length;
          attachments.push({ type: "image", data: bytes.toString("base64"), mimeType });
        } catch (error) {
          throw new Error(`Image ${id} (${basename(path)}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return attachments;
    },
  };
}
