import { stripTerminalSequences, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Call } from "./call-store.ts";
import { type Draw, errorLine, fit, oneLine, str, withRight } from "./draw.ts";
import { askQuestions, leadFor, rightOf, type SummaryContext, summarize, toolTitle } from "./summary.ts";

type AskAnswer = { questionIndex?: number; question?: string; answer?: string | null; selected?: string[]; notes?: string };

// Ask: compact answer receipts, with prompts and options underneath when expanded.
export const askBlock = (ctx: SummaryContext, d: Draw, c: Call, expanded: boolean, indent = ""): string[] => {
  const { th } = d;
  const questions = askQuestions(c.args);
  const details = c.details as { answers?: AskAnswer[]; cancelled?: boolean } | undefined;
  const head = withRight(
    d,
    `${indent}${leadFor(ctx, th, c)} ${toolTitle(ctx, th, c, "ask")}  ${th.fg("accent", summarize(ctx, c))}`,
    rightOf(ctx, th, c),
  );
  if (c.status === "fail") {
    const why = errorLine(c.output);
    return why ? [head, fit(d, `${indent}${th.fg("borderMuted", "╰ ")}${th.fg("error", why)}`)] : [head];
  }
  const answers = new Map((details?.cancelled ? [] : (details?.answers ?? [])).map((a, i) => [a.questionIndex ?? i, a] as const));
  const indexes = expanded ? new Set([...questions.keys(), ...answers.keys()]) : answers.keys();
  const room = Math.max(1, d.width - visibleWidth(d.pad + indent) - 4);
  const rows: string[] = [];
  const addDetail = (text: string, prefix = "") => {
    const lines = wrapTextWithAnsi(oneLine(stripTerminalSequences(text)), Math.max(1, room - visibleWidth(prefix)));
    lines.forEach((line, i) => rows.push(`  ${th.fg("dim", (i ? " ".repeat(visibleWidth(prefix)) : prefix) + line)}`));
  };
  for (const i of indexes) {
    const a = answers.get(i);
    const q = questions[i];
    if (a) {
      const label = q?.header ?? (expanded ? undefined : a.question) ?? `#${i + 1}`;
      const text = a.selected?.length ? a.selected.join(", ") : (a.answer ?? "—");
      rows.push(
        `${th.fg("toolDiffContext", label)}  ${th.fg("success", "✓")} ${th.fg("text", oneLine(text))}${a.notes ? th.fg("dim", `  · ${oneLine(a.notes)}`) : ""}`,
      );
    }
    if (!expanded) continue;
    const question = str(q?.question) ?? a?.question;
    if (question) addDetail(question);
    if (Array.isArray(q?.options)) {
      for (const option of q.options) {
        const label = str(option?.label);
        const description = str(option?.description);
        if (label) addDetail(description ? `${label} — ${description}` : label, "• ");
      }
    }
  }
  if (details?.cancelled) rows.push(th.fg("dim", "no answer"));
  return [head, ...rows.map((r, i) => fit(d, `${indent}${th.fg("borderMuted", i === rows.length - 1 ? "╰ " : "│ ")}${r}`))];
};
