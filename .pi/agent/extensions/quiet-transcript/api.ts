import type { ExtensionAPI, ThemeColor } from "@earendil-works/pi-coding-agent";

export { createTranscriptNoticeRenderer, renderTranscriptNotice, type TranscriptNotice } from "./notification-heading.ts";

type Events = ExtensionAPI["events"];
const COLLECT = "quiet-transcript:v1:tool-presentations";

export type ToolPresentation = {
  readonly label?: string;
  readonly icon?: string;
  readonly color?: ThemeColor;
  /** Suggest showing short previews of successful calls in Highlights. */
  readonly highlight?: boolean;
  readonly summarize?: (args: Readonly<Record<string, unknown>>, cwd: string) => string | undefined;
};

type Collect = (name: string, presentation: ToolPresentation) => void;

/** Declare presentation for an exact tool name during extension setup. */
export const publishToolPresentation = (events: Events, name: string, presentation: ToolPresentation) =>
  events.on(COLLECT, (collect) => (collect as Collect)(name, presentation));

export const collectToolPresentations = (events: Events): ReadonlyMap<string, ToolPresentation> => {
  const presentations = new Map<string, ToolPresentation>();
  const collect: Collect = (name, presentation) => {
    if (name && !presentations.has(name)) presentations.set(name, presentation);
  };
  events.emit(COLLECT, collect);
  return presentations;
};
