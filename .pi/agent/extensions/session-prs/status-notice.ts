import { createTranscriptNoticeRenderer } from "../quiet-transcript/api.ts";
import { prLabel, type PrEvent } from "./events.ts";
import { exactPrUrl } from "./tracked.ts";

export type PrStatusDetails = { url: string; event: PrEvent; title?: string };

const presentation = {
  merged: { status: "merged", tone: "success" },
  closed: { status: "closed", tone: "muted" },
} as const satisfies Record<PrEvent, { status: string; tone: "success" | "muted" }>;

/** `▸ pr · merged · owner/repo#N ↗ · title`, the label linking to the PR; expanded adds the URL. */
export const renderPrStatus = createTranscriptNoticeRenderer<PrStatusDetails>("pr", ({ details }) => {
  if (!details || !exactPrUrl(details.url) || !(details.event in presentation)) return;
  return {
    ...presentation[details.event],
    fields: [{ text: `${prLabel(details.url)} ↗`, href: details.url }, details.title],
    details: [details.url],
  };
});
