import type { EntryRenderer } from "@earendil-works/pi-coding-agent";
import { createTranscriptNoticeRenderer, renderTranscriptNotice } from "../quiet-transcript/api.ts";

export const QUESTION_MESSAGE = "subagents-question";
export const ANSWER_ENTRY = "subagents-answer";

export type SupervisorQuestion = { questionId: string; subagentPath: string; question: string; context?: string };
export type SupervisorAnswer = Pick<SupervisorQuestion, "questionId" | "subagentPath"> & { answer: string };

const validText = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const answerHint = "Answer using subagent_reply.";

export const formatSupervisorQuestion = ({ questionId, subagentPath, question, context }: SupervisorQuestion) =>
  `Supervisor question from ${subagentPath}\nQuestion ID: ${questionId}\n\n${question}${context ? `\n\nContext: ${context}` : ""}\n\n${answerHint}`;

export const renderSupervisorQuestion = createTranscriptNoticeRenderer<SupervisorQuestion>("subagent", ({ details, content }) => {
  if (validText(details?.questionId) && validText(details.subagentPath) && validText(details.question)) {
    return {
      status: "question",
      tone: "warning",
      fields: [details.subagentPath],
      preview: details.question,
      details: [`Question ID: ${details.questionId}`, answerHint],
      markdown: details.context ? `${details.question}\n\nContext: ${details.context}` : details.question,
    };
  }
  // Older sessions contain only the text envelope. Preserve their original body.
  if (typeof content !== "string") return;
  const legacy = /^Supervisor question from (.+)\r?\nQuestion ID: (.+)\r?\n\r?\n([\s\S]*)\r?\n\r?\nAnswer using subagent_reply\.$/.exec(
    content,
  );
  if (!legacy) return;
  const [, subagentPath, questionId, body] = legacy;
  return {
    status: "question",
    tone: "warning",
    fields: [subagentPath],
    preview: body?.split(/\r?\n\r?\nContext: /, 1)[0],
    details: [`Question ID: ${questionId}`, answerHint],
    markdown: body,
  };
});

export const renderSupervisorAnswer: EntryRenderer<SupervisorAnswer> = ({ data }, { expanded }, theme) => {
  if (!validText(data?.questionId) || !validText(data.subagentPath) || !validText(data.answer)) return;
  return renderTranscriptNotice(
    "subagent",
    {
      status: "answered",
      tone: "success",
      fields: [data.subagentPath],
      preview: data.answer,
      details: [`Question ID: ${data.questionId}`],
      markdown: data.answer,
    },
    { expanded, outputPad: 1 },
    theme,
  );
};
