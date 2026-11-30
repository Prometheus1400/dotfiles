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

// How a message's stamp was placed, reused while its last row, the width and the label stay the same.
type Placement = { readonly key: string; readonly style: unknown; readonly how: "none" | "replace" | "append"; readonly row: string };
const placements = new WeakMap<object, Placement>();
const withCachedStamp = (
  owner: object, lines: string[], width: number, pad: number, label: string, style: (label: string) => string, user: boolean,
): string[] => {
  const key = `${width}\0${pad}\0${label}\0${lines.at(-1) ?? ""}`;
  let placed = placements.get(owner);
  if (placed?.key !== key || placed.style !== style) {
    const out = withStamp(lines, width, pad, label, style, user);
    placed = out === lines ? { key, style, how: "none", row: "" }
      : out.length > lines.length ? { key, style, how: "append", row: out.at(-1)! }
      : { key, style, how: "replace", row: out.at(-1)! };
    placements.set(owner, placed);
  }
  if (placed.how === "none") return lines;
  return placed.how === "append" ? [...lines, placed.row] : [...lines.slice(0, -1), placed.row];
};

export function mountTranscriptStamps(theme: () => Theme | undefined, format: (timestamp: number, width: number, assistant: boolean) => string) {
  // A new style per theme, so cached stamps follow theme changes.
  let styled: { theme: Theme | undefined; dim: (text: string) => string } | undefined;
  const dimStyle = () => {
    const th = theme();
    const cached = styled;
    if (cached && cached.theme === th) return cached.dim;
    const dim = (text: string) => th?.fg("dim", text) ?? text;
    styled = { theme: th, dim };
    return dim;
  };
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
            return withCachedStamp(this, lines, width, pad, format(timestamp, width - pad, false), dimStyle(), true);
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
    return withCachedStamp(this, lines, width, outputPad, format(lastMessage.timestamp, width - outputPad, true), dimStyle(), false);
  };
  if (typeof renderAssistant === "function") assistant.render = render;
  return () => {
    active = false;
    removeInsertion();
    if (assistant.render === render) assistant.render = renderAssistant;
  };
}
