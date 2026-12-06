// billion-context-pi records each context nudge as an `acp-nudge` entry with text like
// `[ACP nudge] EMERGENCY 41% · T1 · top range m00012–m00090`. Draw it as a transcript notice row.
import type { EntryRenderer } from "@earendil-works/pi-coding-agent";
import { inline } from "../lib/text.ts";
import { renderTranscriptNotice, type TranscriptNotice } from "./notification-heading.ts";

export const ACP_NUDGE = "acp-nudge";

/** The notice for a nudge record, or a plain one when the text has another shape. */
export const describeAcpNudge = (text: string): TranscriptNotice => {
  const match = /^\[ACP nudge\]( EMERGENCY)? (\d+)% · (.*)$/.exec(inline(text));
  if (!match) return { status: "nudge", tone: "warning", fields: [text] };
  const [, emergency, percent, rest = ""] = match;
  const [tier, ...more] = rest.split(" · ");
  return {
    status: emergency ? "emergency nudge" : "nudge",
    tone: emergency ? "error" : "warning",
    fields: [`${percent}% of input budget`, tier],
    // The largest compressible range shows once the row is expanded.
    ...(more.length ? { details: more } : {}),
  };
};

export const renderAcpNudge: EntryRenderer<{ text?: unknown }> = ({ data }, { expanded }, theme) => {
  const text = typeof data?.text === "string" ? data.text : "";
  if (!text.trim()) return;
  return renderTranscriptNotice("acp", describeAcpNudge(text), { expanded, outputPad: 1 }, theme);
};
