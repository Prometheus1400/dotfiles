import { readFile } from "node:fs/promises";
import { estimateTokens, sessionEntryToContextMessages, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { compactCount } from "../lib/format.ts";
import { group, oneOf, readSettings, section } from "../lib/settings.ts";

const key = "context-timeline";
export const settings = section(
  "contextTimeline",
  group({ weighting: oneOf(["tokens", "messages"], "tokens", "Size context bar segments by estimated tokens or message count") }),
);

type Tier = 1 | 2 | 3;
type Cell = 0 | Tier;
type Fold = { tier: Tier; summary: string };
type Timeline = { ids: readonly string[]; tiers: Cell[]; folds: number; blocks: Map<string, string[]>; covered: Map<string, Fold> };
type Span = { start: number; end: number; tier: Cell };
type TokenLayout = { spans: Span[]; byId: Map<string, Span>; total: number };
type ActivityTool = "search_context" | "decompress";
type ActivityRef = { kind: "block" | "message"; ref: string };
const emptyTimeline: Timeline = { ids: [], tiers: [], folds: 0, blocks: new Map(), covered: new Map() };
const highlightMs = 2500;

const tierStyles = {
  1: ["warning", "╌"],
  2: ["accent", "┄"],
  3: ["mdLink", "┈"],
} as const;

export function projectTimeline(sidecar: unknown, ids: readonly string[]): Timeline | undefined {
  if (!sidecar || typeof sidecar !== "object" || !("blocks" in sidecar) || !Array.isArray(sidecar.blocks)) return;
  if ("schemaVersion" in sidecar && sidecar.schemaVersion !== 1) return;

  const branch = new Set(ids);
  const covered = new Map<string, Fold>();
  const blocks = new Map<string, string[]>();
  let folds = 0;
  for (const block of sidecar.blocks as unknown[]) {
    if (!block || typeof block !== "object" || !("effectiveMessageIds" in block) || !Array.isArray(block.effectiveMessageIds)) continue;
    const members = (block.effectiveMessageIds as unknown[])
      .filter((member): member is string => typeof member === "string")
      .map(entryId)
      .filter(id => branch.has(id));
    if (!members.length) continue;
    if ("blockId" in block && typeof block.blockId === "string") blocks.set(block.blockId, members);
    if (!("active" in block) || block.active !== true || !("tier" in block)) continue;
    const { tier } = block;
    if (tier !== 1 && tier !== 2 && tier !== 3) continue;
    const fold: Fold = { tier, summary: "summary" in block && typeof block.summary === "string" ? block.summary : "" };
    for (const id of members) {
      if (tier > (covered.get(id)?.tier ?? 0)) covered.set(id, fold);
    }
    folds++;
  }
  return { ids, tiers: ids.map(id => covered.get(id)?.tier ?? 0), folds, blocks, covered };
}

// ACP gives extra tool results IDs suffixed with `#<tool-call-id>`.
const entryId = (ref: string) => ref.split("#", 1)[0] ?? ref;

// ACP's tool results have no structured details; only parse their result headers.
export function activityRefs(tool: ActivityTool, text: string): ActivityRef[] {
  if (tool === "search_context") {
    if (!/^Found \d+ match\(es\) for /.test(text)) return [];
    const refs: ActivityRef[] = [];
    for (const [, kind, ref] of text.matchAll(/^(block|message) (\S+) (?:\([^)]+\) )?T\d+ score:\d+\.\d+[^\n]*  "/gm)) {
      if (ref && (kind === "block" || kind === "message")) refs.push({ kind, ref });
    }
    return refs;
  }
  const block = /^(?:Restored block (b\d+) \(\d+ items?\) inline:|Block (b\d+) \(\d+ items?, \d+ chars\) written to )/.exec(text);
  const blockRef = block?.[1] ?? block?.[2];
  if (blockRef) return [{ kind: "block", ref: blockRef }];
  const message = /^Message (\S+) \([^\n]+, block b\d+, \d+ chars\) (?:restored inline:|written to )/.exec(text);
  return message?.[1] ? [{ kind: "message", ref: message[1] }] : [];
}

export function activityIds(timeline: Timeline, refs: readonly ActivityRef[]): Set<string> {
  return new Set(refs.flatMap(({ kind, ref }) => (kind === "block" ? (timeline.blocks.get(ref) ?? []) : [entryId(ref)])));
}

export function usedCells(width: number, tokens: number | null | undefined, contextWindow: number | undefined): number {
  if (tokens == null || tokens <= 0 || !contextWindow || contextWindow <= 0) return 0;
  return Math.min(width, Math.max(1, Math.round((tokens / contextWindow) * width)));
}

export function timelineCells(history: readonly Cell[], width: number): Cell[] {
  const cells = Array<Cell>(width).fill(0);
  if (width === 0) return cells;
  for (const [i, tier] of history.entries()) {
    if (!tier) continue;
    const start = Math.floor((i * width) / history.length);
    const end = Math.max(start + 1, Math.floor(((i + 1) * width) / history.length));
    for (let cell = start; cell < end; cell++) {
      if (tier > (cells[cell] ?? 0)) cells[cell] = tier;
    }
  }
  return cells;
}

export function tokenLayout(timeline: Timeline, messageTokens: (id: string) => number): TokenLayout {
  const spans: Span[] = [];
  const byId = new Map<string, Span>();
  const summaries = new Map<Fold, Span>();
  let total = 0;
  for (const id of timeline.ids) {
    const fold = timeline.covered.get(id);
    const existing = fold && summaries.get(fold);
    if (existing) {
      byId.set(id, existing);
      continue;
    }
    // A fold's retained summary occupies one span, anchored at its first covered entry.
    const weight = Math.max(1, fold ? Math.ceil(fold.summary.length / 4) : messageTokens(id));
    const span: Span = { start: total, end: total + weight, tier: fold?.tier ?? 0 };
    total = span.end;
    spans.push(span);
    byId.set(id, span);
    if (fold) summaries.set(fold, span);
  }
  return { spans, byId, total };
}

const column = (offset: number, total: number, width: number) => Math.round((offset * width) / total);

export function tokenCells(layout: TokenLayout, width: number): Cell[] {
  const cells = Array<Cell>(width).fill(0);
  if (!width || !layout.total) return cells;
  for (const span of layout.spans) cells.fill(span.tier, column(span.start, layout.total, width), column(span.end, layout.total, width));
  return cells;
}

export function tokenHits(layout: TokenLayout, width: number, highlighted: ReadonlySet<string>): boolean[] {
  const hits = Array<boolean>(width).fill(false);
  if (!width || !layout.total) return hits;
  const selected = new Set(Array.from(highlighted, id => layout.byId.get(id)));
  for (const span of selected) {
    if (!span) continue;
    const start = column(span.start, layout.total, width);
    const end = column(span.end, layout.total, width);
    if (start < end) hits.fill(true, start, end);
    else hits[Math.min(start, width - 1)] = true;
  }
  return hits;
}

export default function (pi: ExtensionAPI): void {
  let refresh = async (_ctx: ExtensionContext): Promise<void> => {};
  let showActivity = (_tool: ActivityTool, _text: string): void => {};
  let clearActivity = (): void => {};

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const { weighting } = readSettings(pi, settings, ctx);
    ctx.ui.setWidget(
      key,
      (tui, theme) => {
        let timeline = emptyTimeline;
        let layout: TokenLayout | undefined;
        const tokenWeights = new Map<string, number>();
        const raster = new Map<number, Cell[]>();
        const flashes = new Map<number, boolean[]>();
        let request = 0;
        const update = async (current: ExtensionContext) => {
          const version = ++request;
          const file = current.sessionManager.getSessionFile();
          let sidecar: unknown;
          if (file) {
            try {
              sidecar = JSON.parse(await readFile(`${file}.acp.json`, "utf8"));
            } catch {
              // ACP state may not exist until the first turn.
            }
          }
          if (version !== request) return;
          const entries = new Map(
            current.sessionManager
              .buildContextEntries()
              .flatMap(entry =>
                entry.type === "message" ||
                entry.type === "custom_message" ||
                (weighting === "tokens" && (entry.type === "branch_summary" || entry.type === "compaction"))
                  ? [[entry.id, entry] as const]
                  : [],
              ),
          );
          const ids = [...entries.keys()];
          timeline = projectTimeline(sidecar, ids) ?? { ...emptyTimeline, ids };
          if (weighting === "tokens") {
            layout = tokenLayout(timeline, id => {
              const cached = tokenWeights.get(id);
              if (cached !== undefined) return cached;
              const entry = entries.get(id);
              if (!entry) return 0;
              const tokens = sessionEntryToContextMessages(entry).reduce((sum, message) => sum + estimateTokens(message), 0);
              tokenWeights.set(id, tokens);
              return tokens;
            });
          }
          raster.clear();
          flashes.clear();
          tui.requestRender();
        };
        refresh = update;
        void refresh(ctx);

        let highlight: { tool: ActivityTool; ids: Set<string> } | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        clearActivity = () => {
          clearTimeout(timer);
          highlight = undefined;
          flashes.clear();
          tui.requestRender();
        };
        showActivity = (tool, text) => {
          const ids = activityIds(timeline, activityRefs(tool, text));
          if (!timeline.ids.some(id => ids.has(id))) return;
          clearTimeout(timer);
          highlight = { tool, ids };
          flashes.clear();
          timer = setTimeout(clearActivity, highlightMs);
          tui.requestRender();
        };

        const dim = (text: string) => theme.fg("dim", text);
        const drawTier = (tier: Tier) => {
          const [color, glyph] = tierStyles[tier];
          return theme.fg(color, glyph);
        };
        return {
          render(width) {
            if (width < 1) return [];
            const usage = ctx.getContextUsage();
            const foldLabel = `${timeline.folds} ${timeline.folds === 1 ? "fold" : "folds"}`;
            const usageLabel = usage?.tokens == null ? "" : `${compactCount(usage.tokens)} / ${compactCount(usage.contextWindow)} · `;
            const detail = dim(` · ${usageLabel}${foldLabel}`);
            const suffix = width - visibleWidth(detail) >= 12 ? detail : dim(` · ${foldLabel}`);
            const barWidth = Math.min(32, width - visibleWidth(suffix) - 4);
            if (barWidth < 1) return [truncateToWidth(dim(`ctx · ${foldLabel}`), width)];
            const filled = usedCells(barWidth, usage?.tokens, usage?.contextWindow);
            const active = highlight;
            let cells = raster.get(filled);
            if (!cells) {
              cells = layout ? tokenCells(layout, filled) : timelineCells(timeline.tiers, filled);
              raster.set(filled, cells);
            }
            let hits = flashes.get(filled);
            if (active && !hits) {
              hits = layout
                ? tokenHits(layout, filled, active.ids)
                : timelineCells(
                    timeline.ids.map(id => (active.ids.has(id) ? 1 : 0)),
                    filled,
                  ).map(Boolean);
              flashes.set(filled, hits);
            }
            const bar = cells
              .map((cell, i) => {
                if (!hits?.[i]) return cell ? drawTier(cell) : theme.fg("success", "─");
                const glyph = cell ? tierStyles[cell][1] : "─";
                return active?.tool === "decompress" ? theme.bold(theme.fg("text", glyph)) : theme.fg("mdCode", glyph);
              })
              .join("");
            return [dim("ctx ") + bar + dim("·".repeat(barWidth - filled)) + suffix];
          },
          invalidate() {},
          dispose() {
            request++;
            clearTimeout(timer);
            refresh = async () => {};
            showActivity = () => {};
            clearActivity = () => {};
          },
        };
      },
      { placement: "belowEditor" },
    );
  });
  pi.on("tool_execution_end", (event, ctx) => {
    if (event.isError) return;
    if (event.toolName === "compress") return refresh(ctx);
    if (event.toolName !== "search_context" && event.toolName !== "decompress") return;
    const text: unknown = event.result?.content?.[0]?.text;
    if (typeof text === "string") showActivity(event.toolName, text);
  });
  pi.on("agent_settled", (_event, ctx) => refresh(ctx));
  pi.on("session_tree", (_event, ctx) => {
    clearActivity();
    return refresh(ctx);
  });
  pi.on("session_compact", (_event, ctx) => refresh(ctx));
}
