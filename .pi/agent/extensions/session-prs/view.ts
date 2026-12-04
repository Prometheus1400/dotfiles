import { hyperlink, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { inline } from "../lib/text.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type Color = Parameters<ExtensionContext["ui"]["theme"]["fg"]>[0];
type Field = readonly [color: Color, text: string];
export type Metadata = {
  title?: string;
  baseRefName?: string;
  state?: string;
  isDraft?: boolean;
  statusCheckRollup?: { conclusion?: string; state?: string }[];
  reviewDecision?: string | null;
  mergeStateStatus?: string;
};

export const clean = inline;
const separator = " · ";

export type CiOutcome = "failed" | "passed" | "pending";

export const ciOutcome = (checks: Metadata["statusCheckRollup"]): CiOutcome | undefined => {
  if (!Array.isArray(checks) || !checks.length) return;
  const results = checks.map(check => check?.conclusion || check?.state || "");
  if (
    results.some(result => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(result))
  ) {
    return "failed";
  }
  if (results.every(result => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result))) return "passed";
  return "pending";
};

const ciField = (checks: Metadata["statusCheckRollup"]): Field | undefined => {
  const outcome = ciOutcome(checks);
  if (outcome === "failed") return ["error", "CI failed"];
  if (outcome === "passed") return ["success", "CI passed"];
  if (outcome === "pending") return ["dim", "CI pending"];
};

/** `APPROVED` with merging still blocked once CI has passed means a required review is missing, e.g. from a code owner. */
export const approvedButBlocked = (metadata: Metadata | undefined): boolean =>
  metadata?.reviewDecision === "APPROVED" &&
  metadata.mergeStateStatus === "BLOCKED" &&
  !["failed", "pending"].includes(ciOutcome(metadata.statusCheckRollup) ?? "");

const reviewField = (metadata: Metadata | undefined): Field | undefined => {
  const decision = metadata?.reviewDecision;
  if (approvedButBlocked(metadata)) return ["warning", "approved, merge blocked"];
  if (decision === "APPROVED") return ["success", "approved"];
  if (decision === "CHANGES_REQUESTED") return ["warning", "changes requested"];
  if (decision === "REVIEW_REQUIRED") return ["muted", "review required"];
};

export function renderPrRow(
  url: string,
  metadata?: Metadata,
  width = Infinity,
  theme?: Pick<ExtensionContext["ui"]["theme"], "fg">,
): string {
  if (width < 1) return "";
  const fg = (color: Color, text: string) => theme?.fg(color, text) ?? text;
  const [, owner, repo, , pr] = new URL(url).pathname.split("/");
  const number = `#${pr}`;
  const label = [`${owner}/${repo}${number}`, `${repo}${number}`, number]
    .map(value => `${value} ↗`)
    .find(value => visibleWidth(`PR${separator}${value}`) <= width);
  const link = (text: string) => hyperlink(fg("accent", text), url);
  if (!label) return link(truncateToWidth(number, width, "…"));
  const sep = fg("dim", separator);
  let row = fg("dim", "PR") + sep + link(label);
  let room = width - visibleWidth(row);
  const state = metadata?.isDraft && metadata.state === "OPEN" ? "draft" : clean(metadata?.state).toLowerCase();
  const ci = ciField(metadata?.statusCheckRollup);
  const review = reviewField(metadata);
  const fields: Field[] = [];
  if (state) fields.push([state === "merged" ? "success" : "muted", state]);
  if (ci) fields.push(ci);
  if (review) fields.push(review);
  // Budget for failed checks and requested changes first, but keep the usual display order.
  const priority = ([color]: Field) => (color === "error" ? 0 : color === "warning" ? 1 : 2);
  const fitting = new Set<Field>();
  for (const field of fields.toSorted((a, b) => priority(a) - priority(b))) {
    const cost = visibleWidth(separator + field[1]);
    if (cost > room) continue;
    fitting.add(field);
    room -= cost;
  }
  const base = clean(metadata?.baseRefName);
  const arrow = "→ ";
  const targetOverhead = visibleWidth(separator + arrow);
  if (base && room > targetOverhead + 1) {
    const target = arrow + truncateToWidth(base, room - targetOverhead, "…");
    row += sep + fg("muted", target);
    room -= visibleWidth(separator + target);
  }
  for (const field of fields) if (fitting.has(field)) row += sep + fg(...field);
  const title = clean(metadata?.title);
  if (title && room > visibleWidth(separator) + 1) {
    row += sep + fg("muted", truncateToWidth(title, Math.min(160, room - visibleWidth(separator)), "…"));
  }
  return row;
}
