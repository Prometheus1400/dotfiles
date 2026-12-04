import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { ToolPresentation } from "./api.ts";
import { type Call, type CallView, isActive } from "./call-store.ts";
import { type Config, toolLevel, type ToolView } from "./config.ts";
import { type Draw, drawInlineThinking, fit, highlight, kindOf, type Layout, outputRail, styleOf } from "./draw.ts";
import { diffStats, fileBlock } from "./diff-blocks.ts";
import { askBlock } from "./question.ts";
import { highlightBlock, outputBlock, shouldHighlight, standaloneBlock, thoughtBlock, thoughtRow } from "./output.ts";
import {
  collapsedSummary,
  drawWorkingRow,
  foldedThinkingRow,
  showsLiveBlock,
  splitGroups,
  summaryOpenLine,
  type SummaryContext,
} from "./summary.ts";

export { drawInlineThinking };

export const drawUserShell = (d: Layout, color: "dim" | "bashMode", command: string, rows: readonly string[]): string[] => {
  const { th } = d;
  const prefix = color === "dim" ? "!!" : "!";
  const text = stripTerminalSequences(command).replace(/[\r\n\t]+/g, " ");
  return [
    fit(d, `${th.fg(color, styleOf("bash")[0])} ${th.bold(th.fg(color, prefix))}  ${highlight(text, "bash")}`),
    ...rows.map((line, i) => fit(d, outputRail(th, i === rows.length - 1) + line)),
  ];
};

const spaceBlocks = (blocks: readonly string[][]): string[] => {
  const rows: string[] = [];
  for (const block of blocks) {
    if (!block.length) continue;
    if (rows.length) rows.push("");
    rows.push(...block);
  }
  return rows;
};

// Put the disclosure arrow in the first row's indent rather than repeating the tool name.
const openedLead = (d: Draw, rows: string[]): string[] => {
  const [first, ...rest] = rows;
  return first?.startsWith(d.pad + "  ") ? [d.pad + d.th.fg("accent", "▾ ") + first.slice(d.pad.length + 2), ...rest] : rows;
};

export const createCallRenderer = (
  config: Config,
  transcript: CallView,
  toolPresentations: ReadonlyMap<string, ToolPresentation>,
  now = Date.now,
) => {
  const rows = config.previewRows;
  const ctx: SummaryContext = { config, transcript, toolPresentations, now, diffStats };
  const levelOf = (name: string) => toolLevel(config, name);
  const liveBlock = (c: Call): boolean => showsLiveBlock(config, transcript, c);

  const hasBody = (c: Call): boolean => !!toolPresentations.get(c.name)?.body;

  const opened = (d: Draw, group: readonly Call[]): string[] =>
    spaceBlocks(
      group.flatMap(c => {
        const k = kindOf(c.name);
        const think = transcript.getThought(c.id);
        const before = think ? thoughtBlock(d, think, "  ") : [];
        const thinkAfter = transcript.getThoughtAfter(c.id);
        const after = thinkAfter ? thoughtBlock(d, thinkAfter, "  ") : [];
        const level = levelOf(c.name);
        if (level === "hidden") return [before, after];
        if (k === "edit" || k === "write") return [before, fileBlock(ctx, d, c, true, "  "), after];
        if (k === "ask_user_question") return [before, askBlock(ctx, d, c, true, "  "), after];
        return [
          before,
          outputBlock(ctx, rows, d, c, "  ", hasBody(c) || (k === "web_search" && (level === "inline" || level === "inline-until-done"))),
          after,
        ];
      }),
    );

  const expandedGroup = (d: Draw, group: readonly Call[]): string[] => {
    const lines = opened(d, group);
    return group.filter(c => levelOf(c.name) !== "hidden").length === 1 ? openedLead(d, lines) : [summaryOpenLine(ctx, d, group), ...lines];
  };

  // Highlights shows each thought in full order; the folded summaries then leave thinking out.
  const unthought: SummaryContext = {
    ...ctx,
    transcript: { ...transcript, getThought: () => undefined, getThoughtAfter: () => undefined },
  };

  // Preserve chronology by folding only consecutive calls between previews and thoughts.
  const highlightedGroup = (d: Draw, group: readonly Call[]): string[] => {
    const blocks: string[][] = [];
    let folded: Call[] = [];
    const flush = () => {
      if (folded.length) blocks.push(collapsedSummary(unthought, d, folded));
      folded = [];
    };
    const thought = (text: string | undefined) => {
      if (!text) return;
      flush();
      blocks.push([thoughtRow(ctx, d, text, "  ")]);
    };
    for (const c of group) {
      thought(transcript.getThought(c.id));
      const level = levelOf(c.name);
      if (level !== "hidden" && level !== "native") {
        if (shouldHighlight(ctx, c)) {
          flush();
          blocks.push(openedLead(d, highlightBlock(ctx, rows, d, c, "  ")));
        } else folded.push(c);
      }
      thought(transcript.getThoughtAfter(c.id));
    }
    flush();
    return spaceBlocks(blocks);
  };

  // In nonexpanded views only finished calls leave the working row; Expanded also streams outputs.
  const runLines = (d: Draw, run: readonly Call[], view: ToolView): string[] => {
    const done = run.filter(c => !isActive(c));
    const visible = done.filter(c => levelOf(c.name) !== "hidden");
    if (view !== "expanded")
      return view === "highlights" ? highlightedGroup(d, done) : visible.length ? collapsedSummary(ctx, d, done) : [];
    const live = run.filter(c => isActive(c) && levelOf(c.name) !== "hidden");
    return spaceBlocks([
      visible.length ? expandedGroup(d, done) : [],
      ...live.map(c => outputBlock(ctx, rows, d, c, "  ", false, undefined, "expanded")),
    ]);
  };

  // What one tool row draws at frame time.
  const drawCall = (id: string, d: Draw, view: ToolView): string[] => {
    const self = transcript.getCall(id);
    if (!self) return [];
    const level = levelOf(self.name);
    const expanded = view === "expanded";
    const standalone = () =>
      view === "highlights" && shouldHighlight(ctx, self)
        ? highlightBlock(ctx, rows, d, self)
        : standaloneBlock(ctx, rows, d, self, expanded);
    if (level === "persistent") {
      // The block has no summary to count its thinking, so Collapsed draws the folded label itself.
      const thought = (text: string | undefined): string[] =>
        !text
          ? []
          : expanded
            ? thoughtBlock(d, text, "")
            : view === "highlights"
              ? [thoughtRow(ctx, d, text, "")]
              : [foldedThinkingRow(d, 1)];
      return spaceBlocks([thought(transcript.getThought(id)), standalone(), thought(transcript.getThoughtAfter(id))]);
    }
    const seg = transcript.getSegment(id);
    const ids = seg?.ids ?? [id];
    const live = seg?.live ?? true;
    const getCalls = (group: readonly string[]): Call[] => group.flatMap(i => transcript.getCall(i) ?? []);

    if (!live) {
      if (ids[0] !== id) return [];
      const group = getCalls(ids);
      if (!group.some(c => levelOf(c.name) !== "hidden")) return [];
      if (expanded) return expandedGroup(d, group);
      return view === "highlights" ? highlightedGroup(d, group) : collapsedSummary(ctx, d, group);
    }

    if (liveBlock(self)) return standalone();
    const run = splitGroups(transcript, ids, liveBlock).find(g => g.includes(id)) ?? [id];
    if (run[0] !== id) return [];
    return runLines(d, getCalls(run), view);
  };

  return {
    drawCall,
    drawWorkingRow: (
      th: Draw["th"],
      stats: { elapsedMs: number; tokens: number; estimated: boolean },
      active: readonly Call[],
      width: number,
    ) => drawWorkingRow(ctx, th, stats, active, width),
  };
};
