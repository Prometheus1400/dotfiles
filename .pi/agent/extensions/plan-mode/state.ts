import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { MAX_PLAN_BYTES, type Revision } from "./store.ts";

export type PlanRef = { id: string; title: string };
type Base = { revision: Revision; recovery: string };
export type PlanState =
  | { kind: "off" }
  | { kind: "planning"; plan?: PlanRef; base?: Base }
  | { kind: "review"; plan: PlanRef; submitted: Revision; note?: string; base?: Base }
  | { kind: "approved"; plan: PlanRef; approved: Base };

export const STATE = "local-plan.state.v1";
export const CONTRACT = "local-plan.contract.v1";
export const RECEIPT = "local-plan.receipt.v1";
export const LEGACY_CONTRACT = "plan-mode-transition";
export const readOnly = (state: PlanState) => state.kind === "planning" || state.kind === "review";
export const planRef = (state: PlanState) => (state.kind === "off" ? undefined : state.plan);
export const approved = (state: PlanState) => (state.kind === "approved" ? state.approved : readOnly(state) ? state.base : undefined);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const plan = (value: unknown): value is PlanRef =>
  record(value) && typeof value.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value.id) && typeof value.title === "string";
const revision = (value: unknown): value is Revision =>
  record(value) &&
  typeof value.n === "number" &&
  Number.isSafeInteger(value.n) &&
  value.n > 0 &&
  typeof value.sha256 === "string" &&
  /^[a-f0-9]{64}$/.test(value.sha256);
const base = (value: unknown): value is Base =>
  record(value) && revision(value.revision) && typeof value.recovery === "string" && Buffer.byteLength(value.recovery) <= MAX_PLAN_BYTES;

export function decodeState(value: unknown): PlanState | undefined {
  if (!record(value)) return;
  switch (value.kind) {
    case "off":
      return { kind: "off" };
    case "planning":
      if ((value.plan === undefined || plan(value.plan)) && (value.base === undefined || (value.plan && base(value.base)))) {
        return { kind: "planning", plan: value.plan, base: value.base };
      }
      break;
    case "review":
      if (
        plan(value.plan) &&
        revision(value.submitted) &&
        (value.note === undefined || typeof value.note === "string") &&
        (value.base === undefined || base(value.base))
      ) {
        return { kind: "review", plan: value.plan, submitted: value.submitted, note: value.note, base: value.base };
      }
      break;
    case "approved":
      if (plan(value.plan) && base(value.approved)) return { kind: "approved", plan: value.plan, approved: value.approved };
  }
}

export function replay(branch: readonly SessionEntry[]): { state?: PlanState; invalid: boolean } {
  let invalid = false;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry?.type !== "custom" || entry.customType !== STATE) continue;
    const state = decodeState(entry.data);
    if (state) return { state, invalid };
    invalid = true;
  }
  return { invalid };
}

/** A reply must have reached the conversation after the current snapshot. */
export function hasReplySinceSnapshot(branch: readonly SessionEntry[]): boolean {
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry?.type === "message" && entry.message.role === "user") return true;
    if (entry?.type === "custom" && entry.customType === STATE && decodeState(entry.data)) return false;
  }
  return false;
}

export function contractFor(state: PlanState, path: (id: string, n?: number) => string) {
  const ref = planRef(state);
  const current = state.kind === "review" ? state.submitted : approved(state)?.revision;
  const draft = ref ? path(ref.id) : undefined;
  const file = ref && current ? path(ref.id, current.n) : undefined;
  const details = { state: state.kind, id: ref?.id, n: current?.n, sha256: current?.sha256 };
  const body =
    state.kind === "off"
      ? "Plan mode is off. No plan is pinned. Earlier plan-mode contracts, including those from a previous extension, no longer apply."
      : state.kind === "approved"
        ? `Plan mode is off. Normal tools are available. The pinned plan is revision r${current?.n} at ${JSON.stringify(file)}. Read that file before implementing or reviewing against the plan. For a review, compare it with the diff, verification and requirements, then report what is met, missing or different. Do not change the approved plan; ask the user to /plan revise if needed.`
        : [
            "Plan mode is on. Do not implement. Repo edits, mutating shell commands, and tools outside the allowlist are blocked at call time.",
            "Explore first, then use ask_user_question for choices that affect the plan. Save Markdown with plan({action: 'draft', content: ...}); use plan({action: 'read_draft'}) to see a complete existing draft before changing it. Submit with plan({action: 'submit'}) when it is decision-ready, then wait for the user's approval.",
            "Use `git --no-optional-locks status` and `git --no-optional-locks diff --no-ext-diff --no-textconv` for read-only Git inspection.",
            draft ? `Draft: ${JSON.stringify(draft)}.` : "The first save creates the draft file.",
            state.kind === "review"
              ? `Submitted r${current?.n}: ${JSON.stringify(file)}. Wait for approval or a user reply. Answer questions without changing the draft or reopening the revision. If the user asks for changes, read the current draft and save the revised Markdown with the plan tool, then submit it for approval.`
              : file
                ? `Approved base: ${JSON.stringify(file)}. Read it before revising.`
                : "",
          ]
            .filter(Boolean)
            .join("\n");
  return { customType: CONTRACT, content: `<local_plan v="1" state="${state.kind}">\n${body}\n</local_plan>`, display: false, details };
}

/** Details, not prose, identify the effective contract in Pi's compacted projection. */
export function contractMatches(actual: unknown, expected: ReturnType<typeof contractFor>["details"]): boolean {
  return (
    record(actual) &&
    actual.state === expected.state &&
    actual.id === expected.id &&
    actual.n === expected.n &&
    actual.sha256 === expected.sha256
  );
}
