import { parsePr, prLabel as refLabel } from "../lib/gh.ts";
import { approvedButBlocked, ciOutcome, clean, type CiOutcome, type Metadata } from "./view.ts";

export type PrEvent = "merged" | "closed";

/** `owner/repo#N` for a PR URL; anything else is shown as is. */
export const prLabel = (url: string): string => {
  const ref = parsePr(url);
  return ref ? refLabel(ref) : url;
};

/** The terminal state a PR has reached, if any. */
export const detectEvent = ({ state }: Metadata): PrEvent | undefined =>
  state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : undefined;

export const eventMessage = (url: string, event: PrEvent): string => {
  const label = prLabel(url);
  const untrack = `Call pr({ action: "untrack", url: "${url}" }) to stop tracking it.`;
  switch (event) {
    case "merged":
      return `${label} was merged. It is no longer polled. ${untrack}`;
    case "closed":
      return `${label} was closed without merging. It is no longer polled. ${untrack}`;
  }
};

export const summarize = (url: string, meta?: Metadata): string => {
  if (!meta) return `${prLabel(url)} · status unknown`;
  const state = meta.isDraft && meta.state === "OPEN" ? "draft" : clean(meta.state).toLowerCase();
  const ci = ciOutcome(meta.statusCheckRollup);
  const decision = clean(meta.reviewDecision).toLowerCase().replace(/_/g, " ");
  const review = approvedButBlocked(meta) ? `${decision}, merge blocked` : decision;
  return [prLabel(url), state, ci && `CI ${ci}`, review && `review: ${review}`, clean(meta.title)].filter(Boolean).join(" · ");
};

export type PrRow = { url: string; label: string; summary: string; state?: string; ci?: CiOutcome; review?: string; title?: string };

/** Machine-readable form of {@link summarize}: absent fields are left out. */
export const prRow = (url: string, meta?: Metadata): PrRow => {
  const row: PrRow = { url, label: prLabel(url), summary: summarize(url, meta) };
  if (!meta) return row;
  const state = meta.isDraft && meta.state === "OPEN" ? "draft" : clean(meta.state).toLowerCase();
  const ci = ciOutcome(meta.statusCheckRollup);
  const review = clean(meta.reviewDecision).toLowerCase().replace(/_/g, " ");
  const title = clean(meta.title);
  return { ...row, ...(state && { state }), ...(ci && { ci }), ...(review && { review }), ...(title && { title }) };
};
