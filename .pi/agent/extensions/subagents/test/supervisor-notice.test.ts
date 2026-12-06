import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import {
  ANSWER_ENTRY,
  formatSupervisorQuestion,
  QUESTION_MESSAGE,
  renderSupervisorAnswer,
  renderSupervisorQuestion,
  type SupervisorQuestion,
} from "../supervisor-notice.ts";

const question = {
  questionId: "e171e6ab-afd4-4b13-9ab7-f089f4f79510",
  subagentPath: "delegate · 見直し",
  question: "Which tests should I run?\nThe full suite is slow.",
  context: "One test is **flaky**.",
};
const content = formatSupervisorQuestion(question);
const message = (details?: SupervisorQuestion) => ({
  role: "custom" as const,
  customType: QUESTION_MESSAGE,
  display: true,
  timestamp: 0,
  content,
  details,
});
const options = (expanded: boolean) => ({ expanded, outputPad: 1, keyText: () => "", keyHint: () => "" });
const theme = { fg: (_color: string, text: string) => text } as Theme;
const plain = (line: string) => stripTerminalSequences(line).trimEnd();

initTheme("dark");

test("structured and replayed questions show a compact preview and expand for context", () => {
  for (const details of [question, undefined]) {
    const notice = message(details);
    const collapsed = renderSupervisorQuestion(notice, options(false), theme);
    assert.deepEqual(collapsed?.render(100), [
      " ▸ subagent · question · delegate · 見直し",
      " ╰ Which tests should I run? The full suite is slow.",
    ]);
    const expanded = renderSupervisorQuestion(notice, options(true), theme);
    const rows = expanded?.render(100).map(plain) ?? [];
    assert.match(rows.join("\n"), new RegExp(question.questionId));
    assert.match(rows.join("\n"), /Context: One test is flaky\./);
    assert.match(rows.join("\n"), /Answer using subagent_reply/);
    assert.equal(notice.content, content);
    for (const component of [collapsed, expanded]) {
      assert.ok(component?.render(17).every(line => visibleWidth(line) <= 17));
    }
  }
});

test("answer receipt shows what was delivered and shares the expanded question ID", () => {
  const entry = {
    type: "custom" as const,
    customType: ANSWER_ENTRY,
    id: "receipt",
    parentId: null,
    timestamp: "2026-01-01T00:00:00Z",
    data: {
      questionId: question.questionId,
      subagentPath: question.subagentPath,
      answer: "Run unit tests.\n\nSkip the **full suite**.\x1b[31m",
    },
  };
  const collapsed = renderSupervisorAnswer(entry, options(false), theme);
  const expanded = renderSupervisorAnswer(entry, options(true), theme);
  assert.equal(collapsed?.render(44)[0], " ▸ subagent · answered · delegate · 見直し");
  assert.match(collapsed?.render(44)[1] ?? "", /^ ╰ Run unit tests\./);
  assert.doesNotMatch(collapsed?.render(100).join("\n") ?? "", /\x1b|Question ID/);
  const rows = expanded?.render(80).map(plain).join("\n") ?? "";
  assert.match(rows, new RegExp(question.questionId));
  assert.match(rows, /Skip the full suite\./);
  assert.ok(expanded?.render(16).every(line => visibleWidth(line) <= 16));
  assert.equal(renderSupervisorAnswer({ ...entry, data: undefined }, options(false), theme), undefined);
});
