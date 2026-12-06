// Which PRs a session branch tracks, replayed from its entries.
import { parsePr, samePr } from "../lib/gh.ts";
import type { PrEvent } from "./events.ts";

export const TRACK = "session-prs.track.v1";
export const UNTRACK = "session-prs.untrack.v1";
export const CLEARED = "session-prs.cleared.v1";
export const STATUS = "session-prs.status.v1";

/** A session entry that changes tracking, or a status message already shown for a PR. */
export type TrackedEntry =
  | { readonly kind: "track"; readonly url: string }
  | { readonly kind: "untrack"; readonly url: string }
  | { readonly kind: "cleared" }
  | { readonly kind: "notified"; readonly key: string };

export type Tracked = { readonly urls: readonly string[]; readonly notified: ReadonlySet<string> };

export const emptyTracked: Tracked = { urls: [], notified: new Set() };

/** The canonical PR URL when `text` is exactly one, else `undefined`. */
export const exactPrUrl = (text: string): string | undefined => {
  const ref = parsePr(text);
  return ref?.url === text ? text : undefined;
};

export const notifiedKey = (url: string, event: PrEvent | string): string => `${url.toLowerCase()}|${event}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export const decodeEntry = (entry: unknown): TrackedEntry | undefined => {
  if (!isRecord(entry)) return;
  const { type, customType } = entry;
  const payload = entry.data ?? entry.details;
  const url = isRecord(payload) && typeof payload.url === "string" ? payload.url : undefined;
  if (type === "custom_message" && customType === STATUS && url !== undefined)
    return { kind: "notified", key: notifiedKey(url, isRecord(payload) ? String(payload.event) : "") };
  if (type !== "custom") return;
  if (customType === CLEARED) return { kind: "cleared" };
  if (customType === TRACK && url !== undefined && exactPrUrl(url)) return { kind: "track", url };
  if (customType === UNTRACK && url !== undefined) return { kind: "untrack", url };
};

export const track = (urls: readonly string[], url: string): string[] => [url, ...urls.filter(x => !samePr(x, url))];
export const untrack = (urls: readonly string[], url: string): string[] => urls.filter(x => !samePr(x, url));

export const applyEntry = (state: Tracked, entry: TrackedEntry): Tracked => {
  switch (entry.kind) {
    case "track":
      return { ...state, urls: track(state.urls, entry.url) };
    case "untrack":
      return { ...state, urls: untrack(state.urls, entry.url) };
    case "cleared":
      return { ...state, urls: [] };
    case "notified":
      return { ...state, notified: new Set([...state.notified, entry.key]) };
  }
};

export const replay = (entries: readonly unknown[]): Tracked =>
  entries.reduce<Tracked>((state, raw) => {
    const entry = decodeEntry(raw);
    return entry ? applyEntry(state, entry) : state;
  }, emptyTracked);
