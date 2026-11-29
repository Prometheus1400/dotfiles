import { AssistantMessageComponent, InteractiveMode, UserMessageComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

type ChatMessage = { role: string; timestamp: number };
type AssistantState = {
  lastMessage?: ChatMessage & { content: { type: string; text?: string }[] };
  isStreaming?: boolean;
  outputPad?: number;
};
type ChatRenderer = {
  addMessageToChat(message: ChatMessage, options?: unknown): void;
  chatContainer: { children: unknown[] };
};

export function withStamp(
  lines: string[], width: number, pad: number, label: string, style: (label: string) => string, user: boolean,
): string[] {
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

export function mountTranscriptStamps(theme: () => Theme, format: (timestamp: number, width: number, assistant: boolean) => string) {
  // Pi exposes the components, but not a hook for decorating built-in message rows.
  // Bind the timestamp at the point where Pi creates each user message component.
  const chat = InteractiveMode.prototype as unknown as ChatRenderer;
  const assistant = AssistantMessageComponent.prototype;
  const addMessage = chat.addMessageToChat;
  const renderAssistant = assistant.render;
  let active = true;
  const add: ChatRenderer["addMessageToChat"] = function (this: ChatRenderer, message, options) {
    const children = this.chatContainer?.children;
    const start = children?.length;
    addMessage.call(this, message, options);
    if (!active || message.role !== "user" || start === undefined) return;
    for (const child of this.chatContainer.children.slice(start)) {
      if (!(child instanceof UserMessageComponent)) continue;
      const render = child.render;
      child.render = function (width) {
        const lines = render.call(this, width);
        if (!active) return lines;
        const pad = (this as unknown as { outputPad?: number }).outputPad ?? 1;
        return withStamp(lines, width, pad, format(message.timestamp, width - pad, false), text => theme().fg("dim", text), true);
      };
    }
  };
  const render: typeof assistant.render = function (this: AssistantMessageComponent, width) {
    const lines = renderAssistant.call(this, width);
    const { lastMessage, isStreaming, outputPad = 1 } = this as unknown as AssistantState;
    if (!active || isStreaming || !lastMessage?.content.some(part => part.type === "text" && part.text?.trim())) return lines;
    return withStamp(lines, width, outputPad, format(lastMessage.timestamp, width - outputPad, true), text => theme().fg("dim", text), false);
  };
  if (typeof addMessage !== "function" || typeof renderAssistant !== "function") return () => {};
  chat.addMessageToChat = add;
  assistant.render = render;
  return () => {
    active = false;
    if (chat.addMessageToChat === add) chat.addMessageToChat = addMessage;
    if (assistant.render === render) assistant.render = renderAssistant;
  };
}
