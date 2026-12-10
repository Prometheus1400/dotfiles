import type { ImageContent } from "@earendil-works/pi-ai";
import type { SettingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { Image, truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { registerTranscriptDecoration } from "../native-transcript/insertion.ts";
import { textOf } from "../lib/text.ts";

const chipLabels = (text: string) => [...new Set(text.match(/\[Image [1-9]\d*\]/g))];
const imageLabel = (index: number) => `[Image ${index + 1}]`;

/** A user message's text, or `[Image N]` labels when it carries only images. */
export const userDisplayText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const text = textOf(content, "\n");
  if (text.trim()) return text;
  return content
    .filter(part => part?.type === "image")
    .map((_, index) => imageLabel(index))
    .join(" ");
};

function attachmentPreview(
  images: ImageContent[],
  labeled: number,
  settings: SettingsManager,
  getTheme: () => Theme | undefined,
): Component {
  let widthCells: number | undefined;
  let previews: Image[] | undefined;
  const paint = (label: string) => getTheme()?.fg("bashMode", label) ?? label;
  const fallback = (width: number, index: number) =>
    index < labeled ? [] : [truncateToWidth(" ".repeat(settings.getOutputPad()) + paint(imageLabel(index)), width)];
  return {
    invalidate() {
      previews?.forEach(preview => preview.invalidate());
    },
    render(width) {
      if (!settings.getShowImages()) return images.flatMap((_, index) => fallback(width, index));
      const maxWidthCells = settings.getImageWidthCells();
      if (!previews || maxWidthCells !== widthCells) {
        widthCells = maxWidthCells;
        previews = images.map(({ data, mimeType }) => new Image(data, mimeType, { fallbackColor: () => "" }, { maxWidthCells }));
      }
      return previews.flatMap((preview, index) => {
        const rows = preview.render(width);
        return rows.some(Boolean) ? rows : fallback(width, index);
      });
    },
  };
}

// Pi's user row only consumes text. Keep the original images available to the
// preview row and synthesize text for the native row only when needed.
export function mountTranscriptImages(getTheme: () => Theme | undefined): () => void {
  return registerTranscriptDecoration("image-chips", insertion => {
    const { message, displayMessage } = insertion;
    if (message.role !== "user" || !Array.isArray(message.content) || displayMessage.role !== "user") return;
    const images = message.content.filter((part): part is ImageContent => part.type === "image");
    if (!images.length) return;

    const text = textOf(displayMessage.content);
    const hasText = !!text.trim();
    const labels = hasText ? chipLabels(text) : images.map((_, index) => imageLabel(index));
    return {
      displayMessage: hasText ? undefined : { ...displayMessage, content: labels.join(" ") },
      afterInsert: () => attachmentPreview(images, labels.length, insertion.settings, getTheme),
    };
  });
}
