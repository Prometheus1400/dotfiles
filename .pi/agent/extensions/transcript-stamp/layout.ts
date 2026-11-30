import { AssistantMessageComponent, UserMessageComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { registerTranscriptDecoration } from "../native-transcript/insertion.ts";

type ChatMessage = { role: string; timestamp: number };
type AssistantState = {
  lastMessage?: ChatMessage & { content: { type: string; text?: string }[] };
  isStreaming?: boolean;
  outputPad?: number;
};

export function withStamp(
  lines: readonly string[], width: number, pad: number, label: string, style: (label: string) => string, user: boolean,
): readonly string[] {
  const size = visibleWidth(label);
  const column = width - pad - size;
  if (!lines.length || !label || column < 0) return lines;
  const last = lines.at(-1)!;
  // Replace only terminal padding. Preserve SGR, shell zone markers and cached source rows.
  const padding = / +(?=(?:\x1b\[[0-9;:]*m)*$)/.exec(last);
  if (padding && !/\x1b(?:_G|\]1337;|P)/.test(last)) {
    const start = visibleWidth(last.slice(0, padding.index));
    if (start + (user ? 0 : 2) <= column) {
      const row = last.slice(0, padding.index) + " ".repeat(column - start) + style(label) +
        " ".repeat(pad) + last.slice(padding.index + padding[0].length);
      return [...lines.slice(0, -1), row];
    }
  }
  return user ? lines : [...lines, " ".repeat(column) + style(label)];
}

export function mountTranscriptStamps(theme: () => Theme | undefined, format: (timestamp: number, width: number, assistant: boolean) => string) {
  const dim = (text: string) => theme()?.fg("dim", text) ?? text;
  let active = true;
  const removeInsertion = registerTranscriptDecoration("transcript-timestamps", ({ message }) => {
    if (message.role !== "user") return;
    const { timestamp } = message;
    return {
      afterInsert(nativeRows) {
        for (const child of nativeRows) {
          if (!(child instanceof UserMessageComponent)) continue;
          const render = child.render;
          child.render = function (width) {
            const lines = render.call(this, width);
            if (!active) return lines;
            const pad = (this as unknown as { outputPad?: number }).outputPad ?? 1;
            return withStamp(lines, width, pad, format(timestamp, width - pad, false), dim, true);
          };
        }
      },
    };
  });
  // Pi creates live assistant components outside the chat insertion path.
  const assistant = AssistantMessageComponent.prototype;
  const renderAssistant = assistant.render;
  const render: typeof assistant.render = function (this: AssistantMessageComponent, width) {
    const lines = renderAssistant.call(this, width);
    const { lastMessage, isStreaming, outputPad = 1 } = this as unknown as AssistantState;
    if (!active || isStreaming || !lastMessage?.content.some(part => part.type === "text" && part.text?.trim())) return lines;
    return withStamp(lines, width, outputPad, format(lastMessage.timestamp, width - outputPad, true), dim, false);
  };
  if (typeof renderAssistant === "function") assistant.render = render;
  return () => {
    active = false;
    removeInsertion();
    if (assistant.render === render) assistant.render = renderAssistant;
  };
}
