import { multiline } from "../lib/text.ts";
import type { CompletionDetails } from "./run.ts";
import { createTranscriptNoticeRenderer } from "../quiet-transcript/api.ts";

export const renderAgentCompletion = createTranscriptNoticeRenderer<CompletionDetails>("agent", ({ content, details }) => {
  if (typeof content !== "string") return;
  const message = multiline(content);
  const match = /^Agent (done|failed): ([\s\S]+?)\nRun ID: ([\da-f-]{36})\n\n([\s\S]*)$/i.exec(message);
  if (!match) return;
  const [, outcome, label, id, result] = match;
  const failed = outcome === "failed";
  return {
    status: failed ? "failed" : "done",
    tone: failed ? "error" : "success",
    fields: [typeof details?.model === "string" ? details.model : undefined, label],
    details: [`Run ID: ${id}`],
    markdown: result,
  };
});
