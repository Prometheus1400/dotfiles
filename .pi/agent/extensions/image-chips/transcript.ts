import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { ImageContent } from '@earendil-works/pi-ai';
import { InteractiveMode, type Theme, type SettingsManager } from '@earendil-works/pi-coding-agent';
import { Image, truncateToWidth, type Container } from '@earendil-works/pi-tui';

const chipLabels = (text: string) => [...new Set(text.match(/\[Image [1-9]\d*\]/g))];
const imageLabel = (index: number) => `[Image ${index + 1}]`;

type ChatRenderer = {
  addMessageToChat(message: AgentMessage, options?: unknown): void;
  chatContainer: Container;
  settingsManager: SettingsManager;
};

// Pi currently passes only text to UserMessageComponent. Append the attachments
// at the chat insertion point, where both live and restored messages still have them.
export function mountTranscriptImages(getTheme: () => Theme | undefined): () => void {
  const proto = InteractiveMode.prototype as unknown as ChatRenderer;
  const original = proto.addMessageToChat;
  if (typeof original !== 'function') return () => {};

  const render: typeof original = function (this: ChatRenderer, message, options) {
    if (message.role !== 'user' || !Array.isArray(message.content)) return original.call(this, message, options);
    const images = message.content.filter((part): part is ImageContent => part.type === 'image');
    if (!images.length) return original.call(this, message, options);

    const text = message.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('');
    const labels = text.trim() ? chipLabels(text) : images.map((_, index) => imageLabel(index));
    const display = text.trim() ? message : { ...message, content: labels.join(' ') };
    original.call(this, display, options);

    const settings = this.settingsManager;
    let widthCells: number | undefined;
    let previews: Image[] | undefined;
    const paint = (label: string) => getTheme()?.fg('bashMode', label) ?? label;
    const fallback = (width: number, index: number) => index < labels.length ? []
      : [truncateToWidth(' '.repeat(settings.getOutputPad()) + paint(imageLabel(index)), width)];
    this.chatContainer.addChild({
      invalidate() { previews?.forEach((preview) => preview.invalidate()); },
      render(width) {
        if (!settings.getShowImages()) return images.flatMap((_, index) => fallback(width, index));
        const maxWidthCells = settings.getImageWidthCells();
        if (!previews || maxWidthCells !== widthCells) {
          widthCells = maxWidthCells;
          previews = images.map(({ data, mimeType }) => new Image(data, mimeType, { fallbackColor: () => '' }, { maxWidthCells }));
        }
        return previews.flatMap((preview, index) => {
          const rows = preview.render(width);
          return rows.some(Boolean) ? rows : fallback(width, index);
        });
      },
    });
  };
  proto.addMessageToChat = render;
  return () => {
    if (proto.addMessageToChat === render) proto.addMessageToChat = original;
  };
}
