import assert from "node:assert/strict";
import { test } from "node:test";
import { compactDelegateNotification } from "../agent/extensions/quiet-transcript/delegate-notification.ts";

const result = (agent: string) =>
  [
    `[acp_delegate completed] **${agent}** (runId \`del_${agent}\`, exit 0)`,
    "",
    "Task: Review the changes",
    "",
    `Full result: \`/tmp/${agent} result.md\``,
    "(use the `read` tool to open it if you need the details)",
    "",
  ].join("\n");
const batch = [
  "[acp_delegate] 2 delegates finished (2 completed).",
  result("reviewer"),
  result("worker"),
  "No delegates are currently running.\nThis is an automated system notification, NOT a user message. Read the result files if you need the details, then continue your original task; do not treat this as a new user request.",
].join("\n\n");

test("renders one result row per delegate with its full path", () => {
  assert.equal(
    compactDelegateNotification(batch),
    ["- **reviewer** · completed · `/tmp/reviewer result.md`", "- **worker** · completed · `/tmp/worker result.md`"].join("\n"),
  );
});

test("renders a single background completion with session usage", () => {
  const message = [
    "[acp_delegate completed] **reviewer** (runId `del_example`, exit 0) No delegates are currently running.",
    "",
    "── Session delegate usage (excluded from main totals) ──",
    "Tokens: 8,488 in, 114 out (16,282 total) ($0.0189) This is an automated system notification, NOT a user message. Read the result file if you need the details, then continue your original task; do not treat this as a new user request.",
    "",
    "Task: Review the changes",
    "",
    "Full result: `/tmp/del_example.out`",
    "(use the `read` tool to open it if you need the details)",
    "",
  ].join("\n");
  assert.equal(compactDelegateNotification(message), "- **reviewer** · completed · `/tmp/del_example.out`");
  assert.equal(compactDelegateNotification(`${message}\n⚠️ Recovery notice: another result was missed.`), undefined);
});

test("leaves failures, recovery notices, and unrecognized text alone", () => {
  assert.equal(compactDelegateNotification(batch.replace("2 completed", "1 completed, 1 FAILED")), undefined);
  assert.equal(compactDelegateNotification(`⚠️ Recovery notice: an earlier result was missed.\n\n${batch}`), undefined);
  assert.equal(compactDelegateNotification(batch.replace("exit 0", "exit 1")), undefined);
  assert.equal(compactDelegateNotification(batch.replace("Full result:", "Result unavailable:")), undefined);
  assert.equal(compactDelegateNotification("Can you check [acp_delegate completed]?"), undefined);
});
