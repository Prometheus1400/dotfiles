// Read a PR's merge target and status with `gh`, trusting only fields that decode.
import { runJson } from "../lib/exec.ts";
import { samePr } from "../lib/gh.ts";
import type { Metadata } from "./view.ts";

const pullRequestStates = ["OPEN", "CLOSED", "MERGED"] as const;
const reviewDecisions = ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"] as const;
const mergeStates = ["BEHIND", "BLOCKED", "CLEAN", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE"] as const;

export type GhMetadata = {
  readonly title: string;
  readonly baseRefName?: string;
  readonly state: (typeof pullRequestStates)[number];
  readonly isDraft: boolean;
  readonly statusCheckRollup: NonNullable<Metadata["statusCheckRollup"]>;
  readonly reviewDecision: (typeof reviewDecisions)[number] | null;
  /** Whether GitHub would let the PR merge now; `BLOCKED` covers missing required approvals even when the review decision reads approved. */
  readonly mergeStateStatus?: (typeof mergeStates)[number];
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isPullRequestState = (value: unknown): value is GhMetadata["state"] => pullRequestStates.some(state => state === value);
const isReviewDecision = (value: unknown): value is GhMetadata["reviewDecision"] =>
  value === null || reviewDecisions.some(decision => decision === value);
const isMergeState = (value: unknown): value is NonNullable<GhMetadata["mergeStateStatus"]> => mergeStates.some(state => state === value);

const decodeChecks = (value: unknown): GhMetadata["statusCheckRollup"] | undefined => {
  if (!Array.isArray(value)) return;
  const checks: GhMetadata["statusCheckRollup"] = [];
  for (const item of value) {
    if (!isRecord(item)) return;
    const hasConclusion = "conclusion" in item;
    const hasState = "state" in item;
    if (!hasConclusion && !hasState) return;
    const { conclusion, state } = item;
    if (
      (hasConclusion && conclusion !== null && typeof conclusion !== "string") ||
      (hasState && state !== null && typeof state !== "string")
    )
      return;
    checks.push({
      ...(typeof conclusion === "string" ? { conclusion } : {}),
      ...(typeof state === "string" ? { state } : {}),
    });
  }
  return checks;
};

/** `gh pr view --json` output for `url`, or `undefined` when required fields are missing or malformed. */
export const decodeGhMetadata = (value: unknown, url: string): GhMetadata | undefined => {
  if (!isRecord(value)) return;
  const reviewDecision = value.reviewDecision === "" ? null : value.reviewDecision;
  if (
    typeof value.url !== "string" ||
    !samePr(value.url, url) ||
    typeof value.title !== "string" ||
    !isPullRequestState(value.state) ||
    typeof value.isDraft !== "boolean" ||
    !isReviewDecision(reviewDecision)
  )
    return;
  const statusCheckRollup = decodeChecks(value.statusCheckRollup);
  if (!statusCheckRollup) return;
  return {
    title: value.title,
    ...(typeof value.baseRefName === "string" && value.baseRefName ? { baseRefName: value.baseRefName } : {}),
    state: value.state,
    isDraft: value.isDraft,
    statusCheckRollup,
    reviewDecision,
    ...(isMergeState(value.mergeStateStatus) ? { mergeStateStatus: value.mergeStateStatus } : {}),
  };
};

/** Current metadata for `url`, or `undefined` when gh fails or answers with something malformed. */
export const readPr = (url: string, cwd: string): Promise<GhMetadata | undefined> =>
  runJson(
    "gh",
    ["pr", "view", url, "--json", "url,title,baseRefName,state,isDraft,statusCheckRollup,reviewDecision,mergeStateStatus"],
    { cwd, env: { GH_HOST: new URL(url).hostname }, timeoutMs: 8000, maxBuffer: 1024 * 1024 },
    value => decodeGhMetadata(value, url),
  ).catch(() => undefined);
