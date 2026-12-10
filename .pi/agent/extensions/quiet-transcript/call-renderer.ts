import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { ToolPresentation } from "./api.ts";
import { type Call, type CallView, isActive } from "./call-store.ts";
import { type Config, toolLevel, type ToolView } from "./config.ts";
import { type Draw, drawInlineThinking, fit, highlight, type Layout, outputRail, styleOf } from "./draw.ts";
import { diffStats } from "./diff-blocks.ts";
import { liveDetail } from "./live-pane.ts";
import { standaloneBlock, thoughtRow } from "./output.ts";
import { collapsedSummary, drawWorkingRow, showsLiveBlock, splitGroups, type SummaryContext } from "./summary.ts";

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

export const createCallRenderer = (
  config: Config,
  transcript: CallView,
  toolPresentations: ReadonlyMap<string, ToolPresentation>,
  now = Date.now,
  thinkingVisible = () => true,
) => {
  const rows = config.previewRows;
  const ctx: SummaryContext = { config, transcript, toolPresentations, now, thinkingVisible, diffStats, grouped: new Set() };
  const levelOf = (name: string) => toolLevel(config, name);
  const liveBlock = (c: Call): boolean => showsLiveBlock(config, transcript, c);

  const expandedGroup = (d: Draw, group: readonly Call[]): string[] =>
    spaceBlocks(
      group.flatMap(c => {
        if (levelOf(c.name) === "hidden" || levelOf(c.name) === "native") return [];
        const before = thinkingVisible() ? transcript.getThought(c.id) : undefined;
        const after = thinkingVisible() ? transcript.getThoughtAfter(c.id) : undefined;
        return [
          before ? [thoughtRow(ctx, d, before, "")] : [],
          standaloneBlock(ctx, rows, d, c, true),
          after ? [thoughtRow(ctx, d, after, "")] : [],
        ];
      }),
    );

  // Only completed calls enter the compact history; live detail belongs in the pane.
  const runLines = (d: Draw, run: readonly Call[], view: ToolView): string[] => {
    if (view === "expanded") return expandedGroup(d, run);
    const done = run.filter(c => !isActive(c) && (levelOf("thinking") !== "minimal" || transcript.canPublish?.(c.id) !== false));
    return done.some(c => levelOf(c.name) !== "hidden") ? collapsedSummary(ctx, d, done) : [];
  };

  // What one tool row draws at frame time.
  const drawCall = (id: string, d: Draw, view: ToolView): string[] => {
    const self = transcript.getCall(id);
    if (!self) return [];
    const level = levelOf(self.name);
    const expanded = view === "expanded";
    if (level === "native") return [];
    const stable = !expanded && levelOf("thinking") === "minimal" && (level === "minimal" || level === "persistent");
    if (stable && transcript.canPublish?.(id) === false) return [];
    const standalone = () => standaloneBlock(ctx, rows, d, self, expanded);
    const thought = (text: string | undefined): string[] => (thinkingVisible() && text ? [thoughtRow(ctx, d, text, "")] : []);
    // A call drawn on its own carries the thoughts folded into it, live or settled.
    const withThoughts = () => spaceBlocks([thought(transcript.getThought(id)), standalone(), thought(transcript.getThoughtAfter(id))]);
    if (level === "persistent") return withThoughts();
    const seg = transcript.getSegment(id);
    const ids = seg?.ids ?? [id];
    const live = seg?.live ?? true;
    const getCalls = (group: readonly string[]): Call[] => group.flatMap(i => transcript.getCall(i) ?? []);

    if (!live) {
      if (ids[0] !== id) return [];
      const group = getCalls(ids);
      if (!group.some(c => levelOf(c.name) !== "hidden")) return [];
      if (expanded) return expandedGroup(d, group);
      return collapsedSummary(ctx, d, group);
    }

    if (liveBlock(self)) return withThoughts();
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
      thinking: string,
    ) => drawWorkingRow(ctx, th, stats, active, width, thinking, liveDetail(ctx, th, active[0], thinking)),
  };
};
