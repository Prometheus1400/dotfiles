/** Session-scoped read-only data for consumers that cannot render the terminal widget. */
export const PR_SNAPSHOT = "session-prs:v1:snapshot";

export type PrSnapshotRow = {
  url: string;
  state?: "OPEN" | "DRAFT" | "MERGED" | "CLOSED";
  ci?: "failed" | "passed" | "pending";
  review?: "APPROVED" | "APPROVED_BLOCKED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED";
};

export type PrSnapshot = { reply(rows: readonly PrSnapshotRow[]): void };
