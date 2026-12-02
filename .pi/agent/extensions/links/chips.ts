import { inline } from "../lib/text.ts";
import type { LinksConfig, ProviderId, Providers } from "./config.ts";
import { docsChip } from "./docs.ts";
import { jenkinsChip } from "./jenkins.ts";
import { prChip } from "./pr.ts";
import { slackChip } from "./slack.ts";
import type { Chip } from "./types.ts";

// Match bare links (including inside prose parentheses), not code spans or Markdown link destinations.
const pattern = /(?<!`)(`+)[\s\S]*?(?<!`)\1(?!`)|(?<!\]\()(?<![^\s(])(https:\/\/[^\s<>()\[\]`\\\x00-\x1f\x7f-\x9f]+)/g;
const stripPunctuation = (url: string) => url.replace(/[.,;:!?]+$/, "");
const escapeLabel = (value: string) => value.replace(/[\\[\]*_`~<>]/g, "\\$&");

export const cleanPreview = (value: string) => inline(value);

/** Which link types get chips, and what the configurable ones match. */
export type ChipOptions = {
  readonly providers: Providers;
  /** Jenkins controller hostnames whose build links get chips. */
  readonly jenkinsHosts: readonly string[];
  /** A Drive server is configured, so Docs chips look up the file title. */
  readonly driveTitles: boolean;
};

/** Link types in match order. Each recognizes its own URLs and returns undefined for the rest. */
export const providers: readonly { readonly id: ProviderId; readonly chip: (url: URL, options: ChipOptions) => Chip | undefined }[] = [
  { id: "docs", chip: (url, { driveTitles }) => docsChip(url, driveTitles) },
  { id: "prs", chip: prChip },
  { id: "slack", chip: slackChip },
  { id: "jenkins", chip: (url, { jenkinsHosts }) => jenkinsChip(url, jenkinsHosts) },
];

export const allProviders: Providers = { docs: true, slack: true, jenkins: true, prs: true };

export const defaultChipOptions: ChipOptions = { providers: allProviders, jenkinsHosts: [], driveTitles: true };

export const chipOptions = ({ providers, jenkinsHosts, driveServer }: LinksConfig): ChipOptions => ({
  providers,
  jenkinsHosts,
  driveTitles: driveServer !== undefined,
});

/** The chip from the first enabled provider that recognizes `source`. */
export const chipFor = (source: string, options: ChipOptions): Chip | undefined => {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return;
  }
  if (url.username || url.password || url.port) return;
  for (const { id, chip } of providers) {
    const found = options.providers[id] ? chip(url, options) : undefined;
    if (found) return found;
  }
  return;
};

export const findChips = (text: string, options: ChipOptions = defaultChipOptions): Chip[] => {
  const chips = new Map<string, Chip>();
  for (const [, , raw] of text.matchAll(pattern)) {
    if (!raw) continue;
    const chip = chipFor(stripPunctuation(raw), options);
    if (chip) chips.set(chip.key, chip);
  }
  return [...chips.values()];
};

/**
 * Replaces bare links with Markdown links whose label is the chip and whose destination is the original URL.
 * A Drive chip without a title keeps the bare URL.
 */
export const renderChips = (
  text: string,
  previewOf: (chip: Chip) => string | undefined,
  options: ChipOptions = defaultChipOptions,
): string =>
  text.replace(pattern, (match: string, _code: string | undefined, raw: string | undefined) => {
    if (!raw) return match;
    const url = stripPunctuation(raw);
    const chip = chipFor(url, options);
    if (!chip) return match;
    const preview = previewOf(chip);
    if (!preview && chip.lookup?.kind === "drive") return match;
    const label = preview ? `${chip.label} · ${preview}` : chip.label;
    return `[${escapeLabel(label)}](${url})${raw.slice(url.length)}`;
  });
