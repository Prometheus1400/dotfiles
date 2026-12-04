import { stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ToolBodyView } from "./api.ts";
import { type Call, isActive } from "./call-store.ts";
import { fileBlock } from "./diff-blocks.ts";
import { askBlock } from "./question.ts";
import { type Draw, fit, highlight, kindOf, leftRoom, oneLine, outputRail, sep, str, THINK_ICON, withRight } from "./draw.ts";
import { displayKind, leadFor, lineCount, lineLabel, metaOf, rightOf, type SummaryContext, toolTitle, styledSummary } from "./summary.ts";

export type PreviewRows = {
  readonly output: number;
  readonly read: number;
  readonly highlights: number;
  readonly short: number;
  readonly command: number;
  readonly body: number;
};

export const callHeader = (ctx: SummaryContext, d: Draw, c: Call, indent: string, withSummary = true): string => {
  const { th } = d;
  const title = `${indent}${leadFor(ctx, th, c)} ${toolTitle(ctx, th, c)}`;
  const meta = metaOf(c);
  const tail = meta ? th.fg("error", `  · ${meta}`) : "";
  const right = rightOf(ctx, th, c);
  const separator = displayKind(ctx, c) === "skill" ? ": " : "  ";
  const room = leftRoom(d, right) - visibleWidth(d.pad + title + tail + separator);
  const summary = withSummary ? styledSummary(ctx, th, c, "toolDiffContext", room) : "";
  const args = summary ? separator + summary : "";
  return withRight(d, title + args + tail, right);
};

// A shell call's header shows the whole command, wrapped under where it starts.
// Outside Expanded the command shows at most `command` rows. The rail runs down the continuation rows and ends
// on the last one when no output follows.
const wrappedCommandHeader = (
  ctx: SummaryContext,
  rows: PreviewRows,
  d: Draw,
  c: Call,
  indent: string,
  full: boolean,
  more: boolean,
): string[] => {
  const { th } = d;
  const title = `${indent}${leadFor(ctx, th, c)} ${toolTitle(ctx, th, c)}  `;
  const meta = metaOf(c);
  const tail = meta ? th.fg("error", `  · ${meta}`) : "";
  const right = rightOf(ctx, th, c);
  const command = stripTerminalSequences(str(c.args.command) ?? "")
    .trim()
    .replaceAll("\t", "  ");
  const room = leftRoom(d, right) - visibleWidth(d.pad + title);
  if (!command || room < 8) return [callHeader(ctx, d, c, indent)];
  const wrapped = command.split("\n").flatMap(line => wrapTextWithAnsi(highlight(line, "bash"), room));
  const shown = full || wrapped.length <= rows.command ? wrapped : wrapped.slice(0, rows.command);
  if (shown.length < wrapped.length) shown[shown.length - 1] = truncateToWidth(shown.at(-1)!, room - 2, "") + th.fg("dim", " …");
  const align = " ".repeat(Math.max(0, visibleWidth(title) - visibleWidth(indent) - 2));
  const lines = shown.map((row, i) => {
    const last = i === shown.length - 1;
    const text = row + (last ? tail : "");
    return i === 0 ? withRight(d, title + text, right) : fit(d, `${indent}${outputRail(th, last && !more)}${align}${text}`);
  });
  // In Expanded a blank rail row separates a multi-row command from its output, as for codemode.
  return full && shown.length > 1 && more ? [...lines, fit(d, `${indent}${outputRail(th, false)}`)] : lines;
};

export const thoughtRow = (ctx: SummaryContext, d: Draw, text: string, indent: string): string => {
  const { th } = d;
  const preview = oneLine(text.replace(/^[ \t]*\*\*([^*\r\n]+)\*\*[ \t]*$/gm, "$1"));
  return withRight(
    d,
    `${indent}${th.fg("thinkingMedium", THINK_ICON)} ${th.fg("thinkingMedium", "thinking")}${sep(th)}${th.italic(th.fg("dim", preview))}`,
    th.fg("dim", lineLabel(lineCount(text))),
  );
};

/** The whole thought on the output rail under a thinking header, for Expanded. */
export const thoughtBlock = (d: Draw, text: string, indent: string): string[] => {
  const { th } = d;
  const room = Math.max(10, d.width - visibleWidth(d.pad + indent) - 2);
  const lines = text
    .trim()
    .replace(/^[ \t]*\*\*([^*\r\n]+)\*\*[ \t]*$/gm, "$1")
    .split("\n")
    .flatMap(line => (line.trim() ? wrapTextWithAnsi(line.replaceAll("\t", "  "), room) : [""]));
  return [
    withRight(
      d,
      `${indent}${th.fg("thinkingMedium", THINK_ICON)} ${th.fg("thinkingMedium", "thinking")}`,
      th.fg("dim", lineLabel(lineCount(text))),
    ),
    ...lines.map((line, i) => fit(d, `${indent}${outputRail(th, i === lines.length - 1)}${th.italic(th.fg("thinkingText", line))}`)),
  ];
};

const hasBody = (ctx: SummaryContext, c: Call): boolean => !!ctx.toolPresentations.get(c.name)?.body;

const bodyOf = (ctx: SummaryContext, th: Draw["th"], c: Call, maxRows: number, view: ToolBodyView): readonly string[] => {
  try {
    const call = { ...c, details: c.details };
    return ctx.toolPresentations.get(c.name)?.body?.(call, { th, maxRows, view }) ?? [];
  } catch {
    return [];
  }
};

export const outputBlock = (
  ctx: SummaryContext,
  rows: PreviewRows,
  d: Draw,
  c: Call,
  indent: string,
  full = false,
  maxRows?: number,
  view: ToolBodyView = full ? "expanded" : "live",
): string[] => {
  const { th } = d;
  const body = bodyOf(ctx, th, c, full ? Number.POSITIVE_INFINITY : rows.body, view);
  const preview = view === "live" && c.status !== "fail" ? ctx.toolPresentations.get(c.name)?.collapsedOutput : undefined;
  const hideOutput = c.status !== "fail" && ((view === "highlights" && body.length > 0) || (!!preview && c.status !== "ok"));
  const text = preview?.text ? preview.text(c.output) : c.output;
  const output = hideOutput ? "" : stripTerminalSequences(text).trimEnd().replaceAll("\t", "  ");
  const room = Math.max(1, d.width - visibleWidth(d.pad + indent) - 2);
  const lines = output ? wrapTextWithAnsi(output, room) : [];
  const kind = kindOf(c.name);
  const cap =
    maxRows ?? (kind === "read" && c.status !== "fail" ? rows.read : kind === "bash" || kind === "codemode" ? rows.short : rows.output);
  // Expanded bash shows the whole command and the tail of its output.
  const tail = preview ? lines.slice(0, preview.rows) : full && kind !== "bash" ? lines : lines.slice(-(full ? rows.output : cap));
  const hidden = lines.length - tail.length;
  const hiddenRow = (last: boolean) =>
    fit(d, `${indent}${outputRail(th, last)}${th.fg("dim", preview ? `… ${hidden} more lines` : `… ${hidden} earlier lines`)}`);
  // A blank rail row separates the body from the output.
  const rest = tail.length || hidden > 0;
  const bodyRows = [...body, ...(body.length && rest ? [""] : [])].map((l, i, all) =>
    fit(d, `${indent}${outputRail(th, i === all.length - 1 && !rest)}${l}`),
  );
  return [
    // The body draws the call itself, so the header skips its one-line summary.
    ...(kind === "bash" && !body.length
      ? wrappedCommandHeader(ctx, rows, d, c, indent, full, tail.length > 0)
      : [callHeader(ctx, d, c, indent, !body.length)]),
    ...bodyRows,
    ...(hidden > 0 && !preview ? [hiddenRow(false)] : []),
    ...tail.map((l, i) =>
      fit(
        d,
        `${indent}${outputRail(th, i === tail.length - 1 && !(preview && hidden > 0))}${th.fg(c.status === "fail" ? "error" : "muted", l)}`,
      ),
    ),
    ...(hidden > 0 && preview ? [hiddenRow(true)] : []),
  ];
};

const DEFAULT_HIGHLIGHTS: ReadonlySet<string> = new Set(["edit", "write", "ask_user_question"]);

export const shouldHighlight = (ctx: SummaryContext, c: Call): boolean =>
  c.status === "fail" ||
  (c.status === "ok" &&
    (ctx.config.highlights.get(c.name) ?? ctx.toolPresentations.get(c.name)?.highlight ?? DEFAULT_HIGHLIGHTS.has(c.name)));

export const highlightBlock = (ctx: SummaryContext, rows: PreviewRows, d: Draw, c: Call, indent = ""): string[] => {
  const kind = kindOf(c.name);
  if (c.status === "ok") {
    if (kind === "edit" || kind === "write") return fileBlock(ctx, d, c, false, indent);
    if (kind === "ask_user_question") return askBlock(ctx, d, c, false, indent);
  }
  return outputBlock(ctx, rows, d, c, indent, false, rows.highlights, "highlights");
};

export const standaloneBlock = (ctx: SummaryContext, rows: PreviewRows, d: Draw, c: Call, expanded: boolean): string[] => {
  const kind = kindOf(c.name);
  if (kind === "ask_user_question") return askBlock(ctx, d, c, expanded);
  if (kind === "edit" || kind === "write") return fileBlock(ctx, d, c, expanded);
  return outputBlock(ctx, rows, d, c, "", expanded && !isActive(c), undefined, expanded ? "expanded" : "live");
};
