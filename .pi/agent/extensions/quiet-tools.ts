// Quiet tool rows. A segment is the run of tool calls between two pieces of visible content
// (assistant text or inline thinking, a user message, any other transcript entry). While the agent runs,
// consecutive `minimal` calls in a segment share a summary of the calls that have finished. `inline` calls (edit, write)
// show their diff, and the working row shows elapsed time, tokens, and the call in flight.
// Once the agent settles, foldable segments become compact or grouped summaries. Persistent calls
// keep their own blocks and separate the summaries on either side:
//   ▸ 󰏫 src/config.ts +2 -1 · 󰈙 2 󰍉  3 · 󰅖 1 failed · 14.2s
// ctrl+o (or a click) opens the summary into chronological per-call rows.
//
// Rows are drawn at frame time from a store fed by the tool rows' own render calls (status, args,
// results) and by message events (transcript order and the text between calls). Rows that another row
// draws for them render nothing, which pi's self shell turns into zero lines.
//
// Settings (`quietTools` in settings.json, all optional):
//   collapsedView: "compact" | "grouped" | "auto" (group when the compact summary would be clipped)
//   lead: "icon" | "dot" | "icon+dot" | "bar"
//   levels: { [toolName]: "persistent" | "inline" | "inline-until-done" | "minimal" | "hidden" | "native" }
//   inline-until-done folds when the call finishes; persistent keeps its block; native keeps the tool's renderer.
//   levels.thinking uses the same modes; inline-until-done folds when the assistant message finishes.
//   levels.bash: "native" also keeps Pi's frame for user shell commands (! and !!).
//   skillReads: label SKILL.md reads as skill calls (display only; uses the read level)
//   diffLines, writeLines: preview caps for edit and write blocks
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
  ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { AssistantMessageComponent, BashExecutionComponent, estimateTokens, getLanguageFromPath, highlightCode } from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Color,
  type Component,
  Container,
  mixColors,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { type CollapsedView, collapsedView, fitSummaryDetails, useGroupedView } from "./quiet-tools/collapsed-view.ts";
import { compactDelegateNotification } from "./quiet-tools/delegate-notification.ts";
import { type DockWidget, isDockBlank, orderDockWidgets, spaceDockWidgets } from "./quiet-tools/dock-spacing.ts";
import { compactImageLabels } from "./quiet-tools/image-labels.ts";
import { type ProcessNotification, renderProcessNotification } from "./quiet-tools/process-notification.ts";

// ── config ──────────────────────────────────────────────────────────────────────────────────────────

const LEVELS = ["persistent", "inline", "inline-until-done", "minimal", "hidden", "native"] as const;
type Level = (typeof LEVELS)[number];
type Lead = "icon" | "dot" | "icon+dot" | "bar";

type Config = {
  readonly collapsedView: CollapsedView;
  readonly lead: Lead;
  readonly levels: Readonly<Record<string, Level>>;
  readonly skillReads: boolean;
  readonly diffLines: number;
  readonly writeLines: number;
};

const DEFAULT_LEVELS: Readonly<Record<string, Level>> = {
  edit: "inline",
  write: "inline",
  ask_user_question: "inline",
  thinking: "inline-until-done",
};

const LEADS: readonly Lead[] = ["icon", "dot", "icon+dot", "bar"];

const readConfig = (raw: unknown): Config => {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const levels: Record<string, Level> = { ...DEFAULT_LEVELS };
  if (o.levels && typeof o.levels === "object") {
    for (const [k, v] of Object.entries(o.levels as Record<string, unknown>)) {
      if (LEVELS.includes(v as Level)) levels[k] = v as Level;
    }
  }
  const num = (v: unknown, d: number): number => (typeof v === "number" && v > 0 ? Math.floor(v) : d);
  return {
    collapsedView: collapsedView(o.collapsedView),
    lead: LEADS.includes(o.lead as Lead) ? (o.lead as Lead) : "icon",
    levels,
    skillReads: o.skillReads === true,
    diffLines: num(o.diffLines, 20),
    writeLines: num(o.writeLines, 8),
  };
};

let config: Config = readConfig(undefined);
const levelOf = (name: string): Level => config.levels[name] ?? "minimal";
const foldsThinkingWith = (name: string | undefined): boolean => {
  if (!name) return false;
  const level = levelOf(name);
  return level === "inline" || level === "inline-until-done" || level === "minimal" || level === "persistent";
};

// ── call store ──────────────────────────────────────────────────────────────────────────────────────

type Status = "pending" | "running" | "ok" | "fail";

type Call = {
  readonly id: string;
  name: string;
  args: Record<string, unknown>;
  status: Status;
  cwd: string;
  startedAt?: number;
  durationMs?: number;
  output: string;
  details?: unknown;
};

const calls = new Map<string, Call>();

const callFor = (id: string, name: string, cwd: string): Call => {
  let c = calls.get(id);
  if (!c) {
    c = { id, name, args: {}, status: "pending", cwd, output: "" };
    calls.set(id, c);
  }
  return c;
};

const textOf = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .filter((b): b is { type: "text"; text: string } => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n")
    : "";

type RenderCtx = {
  args: unknown;
  toolCallId: string;
  cwd: string;
  executionStarted: boolean;
  isPartial: boolean;
  isError: boolean;
  durationMs: number | undefined;
  expanded: boolean;
  outputPad: number;
  invalidate: () => void;
  keyText: (id: string) => string;
};

const noteContext = (name: string, ctx: RenderCtx, result?: { content: unknown; details: unknown }): Call => {
  const c = callFor(ctx.toolCallId, name, ctx.cwd);
  c.name = name;
  if (ctx.args && typeof ctx.args === "object") c.args = ctx.args as Record<string, unknown>;
  if (result) {
    c.output = textOf(result.content);
    c.details = result.details;
  }
  const settled = result !== undefined && !ctx.isPartial;
  if (settled) {
    c.status = ctx.isError ? "fail" : "ok";
    c.durationMs = ctx.durationMs ?? c.durationMs;
  } else if (ctx.executionStarted) {
    if (c.status === "pending" || c.status === "running") c.status = "running";
    c.startedAt ??= Date.now();
  }
  requestRender = ctx.invalidate;
  keyText = ctx.keyText;
  return c;
};

let requestRender: () => void = () => {};
// The TUI itself, reached through a widget factory; `requestRender(true)` redraws from a cleared screen.
let tuiHandle: { requestRender(force?: boolean): void } | undefined;
let keyText: (id: string) => string = () => "";

// Thinking folds into the summary of its first tool call when that call is foldable.
const thoughts = new Map<string, string>();

type Block = { type?: string; text?: string; thinking?: string; id?: string; name?: string };

const noteThought = (m: MessageLike): void => {
  const level = levelOf("thinking");
  if (level === "hidden" || level === "native" || level === "persistent") return;
  if (m.role !== "assistant" || !Array.isArray(m.content)) return;
  const blocks = m.content as Block[];
  const first = blocks.find((b) => b.type === "toolCall");
  if (!first?.id || !foldsThinkingWith(first.name)) return;
  const text = blocks.flatMap((b) => b.type === "thinking" && b.thinking?.trim() ? [b.thinking.trim()] : []).join("\n\n");
  if (text) thoughts.set(first.id, text);
};

// Render thinking at its transcript position and fold at the configured boundary.
const mountInlineThinking = (
  level: Exclude<Level, "native">,
  getTheme: () => Theme | undefined,
  getToolsExpanded: () => boolean,
) => {
  const proto: AssistantMessageComponent & { setExpanded?: (expanded: boolean) => void } = AssistantMessageComponent.prototype;
  const updateContent = proto.updateContent;
  const setExpanded = proto.setExpanded;
  const live = new Set<AssistantMessageComponent>();
  const standalone = new WeakSet<AssistantMessageComponent>();
  const visibility = new WeakMap<AssistantMessageComponent, boolean>();
  const syncVisibility = (component: AssistantMessageComponent) => {
    const hide = level !== "persistent" && !live.has(component) && !(standalone.has(component) && getToolsExpanded());
    if (visibility.get(component) === hide) return;
    // Pi rebuilds the message in the setter, so record visibility first.
    visibility.set(component, hide);
    component.setHideThinkingBlock(hide);
  };
  const expand = function (this: AssistantMessageComponent, expanded: boolean) {
    setExpanded?.call(this, expanded);
    if (standalone.has(this)) syncVisibility(this);
  };
  const labels = new WeakMap<AssistantMessageComponent, string>();
  const streamingMessages = new WeakSet<AssistantMessageComponent>();
  const styled = new WeakSet<Component>();
  const update: typeof updateContent = function (this: AssistantMessageComponent, message, streaming) {
    if (streaming === true) streamingMessages.add(this);
    if (streaming === false) streamingMessages.delete(this);
    const hasThinking = message.content.some((block) => block.type === "thinking" && block.thinking.trim());
    if (hasThinking) {
      const first = message.content.find((block) => block.type === "toolCall");
      if (level !== "hidden" && level !== "persistent" && !foldsThinkingWith(first?.name)) standalone.add(this);
      else standalone.delete(this);
      if (streaming && (level === "inline" || level === "inline-until-done")) live.add(this);
      if (level === "inline-until-done" && streaming === false) live.delete(this);
      syncVisibility(this);
    }
    updateContent.call(this, message, streaming);
    if (!hasThinking) return;
    // Pi's Markdown slots preserve the native transcript position and click handling.
    const { markdownSlots, outputPad } = this as unknown as {
      markdownSlots?: readonly { kind: string; markdown: Component }[];
      outputPad?: number;
    };
    for (const { kind, markdown } of markdownSlots ?? []) {
      if (kind !== "thinking" || styled.has(markdown)) continue;
      styled.add(markdown);
      const render = markdown.render.bind(markdown);
      markdown.render = (width) => {
        const th = getTheme();
        const pad = " ".repeat(outputPad ?? 1);
        if (!th || width <= pad.length + 2) return render(width);
        const lines = render(width - 2);
        if (!lines.length) return lines;
        const streaming = streamingMessages.has(this);
        const tail = streaming ? lines.slice(-4) : lines;
        const d = { th, width, pad };
        return [
          fit(d, th.fg("thinkingMedium", `${THINK_ICON} thinking`)),
          ...(tail.length < lines.length ? [fit(d, outputRail(th, false) + th.fg("dim", "… earlier thinking"))] : []),
          ...tail.map((line, i) => fit(d, outputRail(th, i === tail.length - 1) + sliceByColumn(line, pad.length, width - pad.length - 2))),
        ];
      };
    }
    if (level === "hidden" || level === "persistent") return;
    const label = standalone.has(this) ? "▸ thinking" : "";
    if (label !== (labels.get(this) ?? "")) {
      // The setter re-renders the message, so record the label before calling it.
      labels.set(this, label);
      this.setHiddenThinkingLabel(label);
    }
  };
  proto.updateContent = update;
  proto.setExpanded = expand;
  const fold = () => {
    for (const component of live) {
      live.delete(component);
      syncVisibility(component);
    }
  };
  return {
    fold,
    dispose() {
      fold();
      if (proto.updateContent === update) proto.updateContent = updateContent;
      if (proto.setExpanded === expand) {
        if (setExpanded) proto.setExpanded = setExpanded;
        else delete proto.setExpanded;
      }
    },
  };
};

// ── transcript order and segments ───────────────────────────────────────────────────────────────────

type Item = { readonly t: "break" } | { readonly t: "call"; readonly id: string; readonly name: string };
type Segment = { readonly ids: readonly string[]; readonly index: number };

const BREAK: Item = { t: "break" };
const LIVE_THINKING_BREAK: Item = { t: "break" };

const thinkingBreak = (live: boolean): Item | undefined => {
  const level = levelOf("thinking");
  if (level === "persistent") return BREAK;
  if (live && (level === "inline" || level === "inline-until-done")) return LIVE_THINKING_BREAK;
  return undefined;
};

let committed: Item[] = [];
let streaming: Item[] = [];
let segments: Segment[] = [];
let segmentOf = new Map<string, Segment>();
let signature = "";
// Segments at or after this index belong to the run in progress and are not folded yet.
let liveFrom = Number.POSITIVE_INFINITY;

type MessageLike = { role?: string; content?: unknown };

const itemsOfMessage = (m: MessageLike, live = false): Item[] => {
  if (m.role === "toolResult") return [];
  if (m.role !== "assistant") return [BREAK];
  if (!Array.isArray(m.content)) return [];
  const out: Item[] = [];
  const thoughtBoundary = thinkingBreak(live);
  for (const b of m.content as Block[]) {
    if (b.type === "text" && b.text?.trim()) out.push(BREAK);
    else if (thoughtBoundary && b.type === "thinking" && b.thinking?.trim()) out.push(thoughtBoundary);
    else if (b.type === "toolCall" && b.id && b.name) out.push({ t: "call", id: b.id, name: b.name });
  }
  return out;
};

const rebuild = (): void => {
  const items = [...committed, ...streaming];
  const sig = items.map((i) => (i.t === "call" ? i.id : "|")).join(",");
  if (sig === signature) return;
  signature = sig;
  const segs: Segment[] = [];
  const of = new Map<string, Segment>();
  let cur: string[] | undefined;
  for (const it of items) {
    const level = it.t === "call" ? levelOf(it.name) : undefined;
    if (it.t === "break" || level === "native" || level === "persistent") {
      cur = undefined;
      continue;
    }
    if (!cur) {
      cur = [];
      segs.push({ ids: cur, index: segs.length });
    }
    cur.push(it.id);
    of.set(it.id, segs[segs.length - 1]!);
  }
  segments = segs;
  segmentOf = of;
};

const ingestBranch = (ctx: ExtensionContext): void => {
  const items: Item[] = [];
  thoughts.clear();
  for (const e of ctx.sessionManager.getBranch() as { type: string; message?: MessageLike }[]) {
    if (e.type === "message" && e.message) {
      items.push(...itemsOfMessage(e.message));
      noteThought(e.message);
    }
    else if (e.type === "custom_message" || e.type === "compaction" || e.type === "branch_summary") items.push(BREAK);
  }
  committed = items;
  streaming = [];
  signature = "";
  liveFrom = Number.POSITIVE_INFINITY;
  rebuild();
};

const isActive = (c: Call): boolean => c.status === "running" || c.status === "pending";

const showsLiveBlock = (c: Call): boolean => {
  const level = levelOf(c.name);
  return level === "inline" || (level === "inline-until-done" && isActive(c));
};

// Standalone live blocks split the compact runs on either side.
const liveGroups = (ids: readonly string[]): string[][] => {
  const out: string[][] = [];
  let run: string[] | undefined;
  for (const id of ids) {
    const call = calls.get(id);
    if (call && showsLiveBlock(call)) {
      out.push([id]);
      run = undefined;
    } else {
      if (!run) {
        run = [];
        out.push(run);
      }
      run.push(id);
    }
  }
  return out;
};

// ── colors ──────────────────────────────────────────────────────────────────────────────────────────

type Palette = {
  readonly theme: Theme;
  readonly plusBg: string;
  readonly minusBg: string;
  readonly plusEmph: string;
  readonly minusEmph: string;
};

let palette: Palette | undefined;

const paletteFor = (theme: Theme): Palette => {
  if (palette?.theme === theme) return palette;
  const c = theme.colors as Readonly<Record<string, Color>>;
  const base = c.userMessageBg!;
  const mode = theme.getColorMode();
  const tint = (token: string, amount: number): string =>
    backgroundAnsi(mixColors(base, c[token]!, amount, "srgb"), mode);
  palette = {
    theme,
    plusBg: tint("toolDiffAdded", 0.2),
    minusBg: tint("toolDiffRemoved", 0.2),
    plusEmph: tint("toolDiffAdded", 0.35),
    minusEmph: tint("toolDiffRemoved", 0.35),
  };
  return palette;
};

const RESET = "\x1b[0m";

// Keep `bg` under text that resets its own attributes.
const underBg = (s: string, bg: string): string =>
  bg + s.replaceAll("\x1b[0m", `\x1b[0m${bg}`).replaceAll("\x1b[49m", bg);

// ── formatting ──────────────────────────────────────────────────────────────────────────────────────

type ToolStyle = readonly [icon: string, color: Parameters<Theme["fg"]>[0]];

const TOOL_STYLES: Readonly<Record<string, ToolStyle>> = {
  bash: ["\ue795", "bashMode"],
  read: ["\u{f0219}", "borderAccent"],
  skill: ["\u{f00ba}", "accent"],
  grep: ["\u{f0349}", "mdLink"],
  find: ["\u{f0349}", "mdLink"],
  ls: ["\u{f024b}", "borderAccent"],
  edit: ["\u{f03eb}", "accent"],
  write: ["\u{f0752}", "success"],
  mcp: ["\u{f048d}", "toolTitle"],
  codemode: ["\u{f031e}", "warning"],
  subagent: ["\u{f06a9}", "toolTitle"],
  process: ["\uf0ae", "bashMode"],
  ask_user_question: ["\uf059", "accent"],
  todo: ["\uf046", "accent"],
  web_search: ["\u{f0349}", "accent"],
  compress: ["\u{f0615}", "warning"], // arrow-collapse
  decompress: ["\u{f0616}", "warning"], // arrow-expand
  search_context: ["\u{f0349}", "accent"],
  acp_status: ["\uf05a", "mdLink"],
  acp_cache: ["\u{f01bc}", "mdLink"],
  acp_rule: ["\u{f014d}", "mdLink"],
  acp_delegate: ["\u{f06a9}", "bashMode"],
  acp_delegate_wait: ["\u{f051b}", "bashMode"],
  acp_delegate_cancel: ["\u{f073a}", "bashMode"],
};
const FALLBACK_STYLE: ToolStyle = ["\uf013", "borderAccent"];
const THINK_ICON = "\u{f09d1}";
const RUN_ICON = "\u{f051b}"; // md-timer_outline
const FAIL_ICON = "\u{f0156}";

const kindOf = (name: string): string => (name.startsWith("mcp__") ? "mcp" : name);
const styleOf = (kind: string): ToolStyle => Object.hasOwn(TOOL_STYLES, kind) ? TOOL_STYLES[kind]! : FALLBACK_STYLE;

const duration = (ms: number): string => {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
};

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const thoughtPreview = (text: string): string =>
  oneLine(text.replace(/^[ \t]*\*\*([^*\r\n]+)\*\*[ \t]*$/gm, "$1"));

const shortPath = (p: string, cwd: string): string => {
  if (p.startsWith(cwd + "/")) return p.slice(cwd.length + 1);
  const home = homedir();
  return p === home ? "~" : p.startsWith(home + "/") ? "~" + p.slice(home.length) : p;
};

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const skillName = (c: Call): string | undefined => {
  if (!config.skillReads || c.name !== "read") return;
  const path = str(c.args.path) ?? str(c.args.file_path);
  if (!path || basename(path) !== "SKILL.md" || path.endsWith("/")) return;
  const name = basename(dirname(resolve(c.cwd, path)));
  return oneLine(stripTerminalSequences(name)) || "SKILL.md";
};
const displayKind = (c: Call): string => skillName(c) ? "skill" : kindOf(c.name);
const readRange = (a: Call["args"]): string =>
  a.offset || a.limit ? `:${a.offset ?? 1}${a.limit ? `+${a.limit}` : ""}` : "";

type AskQuestion = { header?: string; question?: string; options?: { label?: string; description?: string }[] };

const askQuestions = (args: Call["args"]): AskQuestion[] =>
  Array.isArray(args.questions) ? args.questions : [];

const summarize = (c: Call): string => {
  const a = c.args;
  const path = str(a.path) ?? str(a.file_path);
  switch (kindOf(c.name)) {
    case "bash":
      return oneLine(str(a.command) ?? "");
    case "read":
      return (skillName(c) ?? shortPath(path ?? "", c.cwd)) + readRange(a);
    case "grep":
    case "find":
      return [str(a.pattern), path && shortPath(path, c.cwd)].filter(Boolean).join("  ");
    case "ls":
    case "edit":
    case "write":
      return shortPath(path ?? ".", c.cwd);
    case "codemode": {
      const line = (str(a.code) ?? "").split("\n").find((l) => l.trim() && !l.trim().startsWith("//"));
      return oneLine(line ?? "");
    }
    case "ask_user_question":
      return askQuestions(a)
        .map((q) => q?.header)
        .filter(Boolean)
        .join(" · ");
    case "subagent": {
      if (str(a.action)) return `${a.action}${str(a.id) ? ` ${a.id}` : ""}`;
      if (str(a.agent)) return `${a.agent} · ${oneLine(str(a.task) ?? "")}`;
      const tasks = (a.args as { tasks?: unknown[] } | undefined)?.tasks;
      return a.workflow ? `workflow${Array.isArray(tasks) ? ` · ${tasks.length} tasks` : ""}` : "";
    }
    case "mcp": {
      const [, server, ...rest] = c.name.split("__");
      const fields = Object.entries(a)
        .filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))
        .slice(0, 2)
        .map(([k, v]) => `${k}=${oneLine(String(v))}`);
      return [`${server}.${rest.join("__")}`, ...fields].join("  ");
    }
    default:
      return oneLine(
        Object.values(a)
          .filter((v) => typeof v === "string")
          .join(" "),
      );
  }
};

// A failed call's most telling line: the first that looks like an error, else the last.
const errorLine = (s: string): string => {
  const lines = s.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
  return oneLine(lines.find((l) => /error|fail|✕|×|exception|denied|not found/i.test(l)) ?? lines.at(-1) ?? "");
};

const exitNote = (c: Call): string | undefined => {
  if (c.status !== "fail" || kindOf(c.name) !== "bash") return undefined;
  const m = c.output.match(/exit(?:ed with)? code:? (\d+)/i);
  return m ? `exit ${m[1]}` : undefined;
};

type DiffLine =
  | { readonly kind: "gap" }
  | { readonly kind: " " | "+" | "-"; readonly n: number; readonly code: string };

const parseDiff = (diff: string): DiffLine[] =>
  diff.split("\n").flatMap((l): DiffLine[] => {
    const m = l.match(/^([ +-])\s*(\d+) (.*)$/);
    if (m) return [{ kind: m[1] as " " | "+" | "-", n: Number(m[2]), code: m[3]! }];
    return l.trim() === "..." ? [{ kind: "gap" }] : [];
  });

const diffStats = (c: Call): { add: number; rem: number } => {
  if (kindOf(c.name) === "write") {
    const content = str(c.args.content) ?? "";
    return { add: content ? content.replace(/\n$/, "").split("\n").length : 0, rem: 0 };
  }
  const diff = str((c.details as { diff?: unknown } | undefined)?.diff) ?? "";
  let add = 0;
  let rem = 0;
  for (const l of parseDiff(diff)) {
    if (l.kind === "+") add++;
    else if (l.kind === "-") rem++;
  }
  return { add, rem };
};

// ── drawing ─────────────────────────────────────────────────────────────────────────────────────────

type Draw = {
  readonly th: Theme;
  readonly width: number;
  readonly pad: string;
};

const sep = (th: Theme): string => th.fg("borderMuted", " · ");

const statusColor = (s: Status): "bashMode" | "success" | "error" =>
  s === "ok" ? "success" : s === "fail" ? "error" : "bashMode";

const leadFor = (th: Theme, c: Call): string => {
  const status = statusColor(c.status);
  const [icon, color] = styleOf(displayKind(c));
  switch (config.lead) {
    case "dot":
      return th.fg(status, "⦁");
    case "icon":
      return th.fg(c.status === "fail" ? "error" : color, icon);
    case "icon+dot":
      return `${th.fg(color, icon)} ${th.fg(status, "⦁")}`;
    case "bar":
      return th.fg(status, "▌");
  }
};

const toolTitle = (th: Theme, c: Call, label = displayKind(c)): string =>
  th.bold(th.fg(c.status === "fail" ? "error" : styleOf(displayKind(c))[1], label));

const fit = (d: Draw, line: string): string => truncateToWidth(d.pad + line, d.width, "…");

const elapsed = (c: Call): string | undefined =>
  c.durationMs !== undefined
    ? duration(c.durationMs)
    : c.startedAt !== undefined
      ? duration(Date.now() - c.startedAt)
      : undefined;

const metaOf = (c: Call): string | undefined => exitNote(c);

const styledPath = (th: Theme, path: string, room: number, range = ""): string => {
  if (room <= 0) return "";
  const end = path.lastIndexOf("/", path.endsWith("/") ? path.length - 2 : path.length - 1) + 1;
  const name = path.slice(end);
  const suffix = visibleWidth(name + range) <= room ? range : "";
  if (visibleWidth(path + suffix) <= room) {
    return th.fg("toolDiffContext", path.slice(0, end)) + th.fg("text", name) + th.fg("dim", suffix);
  }
  const segments = path.slice(0, end).split("/").filter(Boolean);
  let dirs = "";
  for (let i = segments.length - 1; i >= 0; i--) {
    const next = `${segments[i]}/${dirs}`;
    if (visibleWidth(`…/${next}${name}${suffix}`) > room) break;
    dirs = next;
  }
  const prefix = visibleWidth(`…/${name}${suffix}`) <= room ? `…/${dirs}` : "";
  return th.fg("toolDiffContext", prefix) + th.fg("text", truncateToWidth(name, room, "…")) + th.fg("dim", suffix);
};

const styledSummary = (th: Theme, c: Call, color: "toolOutput" | "toolDiffContext", room = Infinity): string => {
  const kind = displayKind(c);
  const text = summarize(c);
  const path = str(c.args.path) ?? str(c.args.file_path);
  if (kind === "bash" && text) return highlight(text, "bash");
  if (kind === "read" || kind === "ls") {
    return styledPath(th, shortPath(path ?? (kind === "ls" ? "." : ""), c.cwd), room, kind === "read" ? readRange(c.args) : "");
  }
  if ((kind === "grep" || kind === "find") && path) {
    const pattern = str(c.args.pattern);
    const prefix = pattern ? `${pattern}  ` : "";
    if (visibleWidth(prefix) < room) return th.fg(color, prefix) + styledPath(th, shortPath(path, c.cwd), room - visibleWidth(prefix));
  }
  return th.fg(color, text);
};

const leftRoom = (d: Draw, right: string): number => right ? Math.max(10, d.width - visibleWidth(right) - 2) : d.width;

// `left` with `right` flush against the right edge.
const withRight = (d: Draw, left: string, right: string): string => {
  if (!right) return fit(d, left);
  const room = leftRoom(d, right);
  const head = truncateToWidth(d.pad + left, room, "…");
  return head + " ".repeat(Math.max(0, room - visibleWidth(head))) + "  " + right;
};

const LINE_COUNTED = new Set(["bash", "read", "grep", "find", "ls", "codemode", "mcp", "process", "subagent"]);

const lineCount = (s: string): number => s.split("\n").filter((l) => l.trim()).length;
const lineLabel = (count: number): string => `${count} ${count === 1 ? "line" : "lines"}`;

// The right column of an opened row: output size, then time taken.
const rightOf = (th: Theme, c: Call): string => {
  const k = kindOf(c.name);
  const size = c.status !== "fail" && LINE_COUNTED.has(k) && c.output ? lineLabel(lineCount(c.output)) : "";
  return th.fg("dim", [size, elapsed(c)].filter(Boolean).join(" · "));
};

const callHeader = (d: Draw, c: Call, indent: string): string => {
  const { th } = d;
  const title = `${indent}${leadFor(th, c)} ${toolTitle(th, c)}`;
  const meta = metaOf(c);
  const tail = meta ? th.fg("error", `  · ${meta}`) : "";
  const right = rightOf(th, c);
  const separator = displayKind(c) === "skill" ? ": " : "  ";
  const room = leftRoom(d, right) - visibleWidth(d.pad + title + tail + separator);
  const args = summarize(c) ? separator + styledSummary(th, c, "toolDiffContext", room) : "";
  return withRight(d, title + args + tail, right);
};

const summaryTitle = (th: Theme, icon: string, label?: string): string =>
  th.fg("muted", label ? `${icon} ${label}` : icon);

const summaryCount = (th: Theme, count: number): string => th.fg("dim", ` ${count}`);

const toolChips = (th: Theme, group: readonly Call[]): string[] => {
  const counts = new Map<string, number>();
  let firstSkill: string | undefined;
  for (const c of group) {
    const k = displayKind(c);
    if (k === "edit" || k === "write") continue;
    if (k === "skill") firstSkill ??= skillName(c);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts].map(([k, n]) => {
    const [icon] = styleOf(k);
    const label = k === "ask_user_question" ? "ask" : k === "skill" && n === 1 && firstSkill ? `skill: ${firstSkill}` : k;
    return summaryTitle(th, icon, label) + (n > 1 ? summaryCount(th, n) : "");
  });
};

// The shortest trailing path that tells each file apart from the others: the basename, unless two
// files in the list share it, then as many parent directories as it takes.
const uniqueSuffixes = (paths: readonly string[]): Map<string, string> => {
  const parts = new Map(paths.map((p) => [p, p.split("/")]));
  const out = new Map<string, string>();
  for (const p of paths) {
    const segs = parts.get(p)!;
    let n = 1;
    const tail = (k: number): string => segs.slice(-k).join("/");
    while (n < segs.length && paths.some((q) => q !== p && tail(n) === parts.get(q)!.slice(-n).join("/"))) n++;
    out.set(p, tail(n));
  }
  return out;
};

const fileChips = (th: Theme, group: readonly Call[], showIcon = true): string[] => {
  const files = new Map<string, { kind: string; add: number; rem: number }>();
  for (const c of group) {
    const k = kindOf(c.name);
    if ((k !== "edit" && k !== "write") || c.status === "fail") continue;
    const path = shortPath(str(c.args.path) ?? str(c.args.file_path) ?? "?", c.cwd);
    const { add, rem } = diffStats(c);
    const f = files.get(path) ?? { kind: k, add: 0, rem: 0 };
    files.set(path, { kind: f.kind, add: f.add + add, rem: f.rem + rem });
  }
  const names = uniqueSuffixes([...files.keys()]);
  return [...files].map(([path, f]) => {
    const [icon] = styleOf(f.kind);
    const lead = showIcon ? `${summaryTitle(th, icon)} ` : "";
    const stats = th.fg("success", ` +${f.add}`) + (f.rem ? th.fg("error", ` -${f.rem}`) : "");
    return `${lead}${th.fg("toolOutput", names.get(path) ?? path)}${stats}`;
  });
};

const summaryLine = (d: Draw, calls: readonly Call[], open: boolean): string => {
  const { th } = d;
  const group = calls.filter((c) => levelOf(c.name) !== "hidden");
  const fails = group.filter((c) => c.status === "fail").length;
  const ms = group.reduce((t, c) => t + (c.durationMs ?? 0), 0);
  const thinks = group.filter((c) => thoughts.has(c.id)).length;
  const parts = [
    ...(thinks ? [summaryTitle(th, THINK_ICON) + summaryCount(th, thinks)] : []),
    ...fileChips(th, group),
    ...toolChips(th, group),
    ...(fails ? [th.fg("error", `${FAIL_ICON} ${fails} failed`)] : []),
    ...(ms ? [th.fg("dim", duration(ms))] : []),
  ];
  const lead = th.fg("accent", open ? "▾ " : "▸ ");
  return lead + parts.join(sep(th));
};

const groupedDetails = (th: Theme, kind: string, calls: readonly Call[]): string[] => {
  if (kind === "edit" || kind === "write") return fileChips(th, calls, false);
  const clean = (label: string) => oneLine(stripTerminalSequences(label));
  if (kind === "read" || kind === "ls") {
    const paths = [...new Set(calls.map((c) => {
      const path = str(c.args.path) ?? str(c.args.file_path) ?? (kind === "ls" ? "." : "");
      return path && (clean(shortPath(path, c.cwd)).replace(/\/+$/, "") || "/");
    }).filter(Boolean))];
    return [...uniqueSuffixes(paths).values()].map((label) => th.fg("toolOutput", label || "/"));
  }
  return [...new Set(calls.map((c) => clean(summarize(c))).filter(Boolean))].map((label) => th.fg("toolOutput", label));
};

const groupedSummary = (d: Draw, group: readonly Call[]): string[] => {
  const { th } = d;
  const byKind = new Map<string, Call[]>();
  for (const c of group) {
    if (levelOf(c.name) === "hidden") continue;
    const kind = displayKind(c);
    const row = byKind.get(kind);
    if (row) row.push(c);
    else byKind.set(kind, [c]);
  }
  const thinks = group.filter((c) => thoughts.has(c.id)).length;
  const thinking = thinks ? [fit(d, th.fg("accent", "▸ ") + summaryTitle(th, THINK_ICON, "thinking") + summaryCount(th, thinks))] : [];
  const rows = [...byKind].map(([kind, calls], index) => {
    const [icon] = styleOf(kind);
    const singleSkill = kind === "skill" && calls.length === 1 ? skillName(calls[0]!) : undefined;
    const label = singleSkill ? `skill: ${singleSkill}` : kind === "ask_user_question" ? "ask" : kind;
    const title = summaryTitle(th, icon, label);
    const failures = calls.filter((c) => c.status === "fail").length;
    const tally = singleSkill ? "" : summaryCount(th, calls.length);
    const failure = failures ? sep(th) + th.fg("error", `${failures} failed`) : "";
    const lead = index === 0 && !thinks ? th.fg("accent", "▸ ") : "  ";
    const fixedWidth = visibleWidth(d.pad + lead + tally + failure);
    const titleWidth = visibleWidth(title);
    const ms = calls.reduce((total, c) => total + (c.durationMs ?? 0), 0);
    const time = ms ? th.fg("dim", duration(ms)) : "";
    const timeWidth = visibleWidth(time + d.pad);
    const showTime = !!time && fixedWidth + titleWidth + 3 + timeWidth <= d.width;
    const bodyWidth = showTime ? d.width - timeWidth - 3 : d.width;
    const head = lead + truncateToWidth(title, Math.max(0, bodyWidth - fixedWidth), "…") + tally + failure;
    const details = fitSummaryDetails(singleSkill ? [] : groupedDetails(th, kind, calls), bodyWidth - visibleWidth(d.pad + head + sep(th)),
      visibleWidth, th.fg("borderMuted", ", "), (count) => th.fg("dim", `+${count}`));
    const body = fit({ ...d, width: bodyWidth }, details ? head + sep(th) + details : head);
    return showTime ? body + " ".repeat(d.width - visibleWidth(body) - timeWidth) + time + d.pad : body;
  });
  return [...thinking, ...rows];
};

const collapsedSummary = (d: Draw, group: readonly Call[]): string[] => {
  const compact = summaryLine(d, group, false);
  return useGroupedView(config.collapsedView, visibleWidth(d.pad + compact), d.width)
    ? groupedSummary(d, group) : [fit(d, compact)];
};

// Thinking in an opened group: one line, the newest words of the text.
const thoughtRow = (d: Draw, text: string, indent: string): string => {
  const { th } = d;
  return withRight(
    d,
    `${indent}${th.fg("thinkingMedium", THINK_ICON)} ${th.fg("thinkingMedium", "thinking")}${sep(th)}${th.italic(th.fg("dim", thoughtPreview(text)))}`,
    th.fg("dim", lineLabel(lineCount(text))),
  );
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

const opened = (d: Draw, group: readonly Call[]): string[] =>
  spaceBlocks(group.flatMap((c) => {
    const k = kindOf(c.name);
    const think = thoughts.get(c.id);
    const before = think ? [thoughtRow(d, think, "  ")] : [];
    const level = levelOf(c.name);
    if (level === "hidden") return [before];
    if (k === "edit" || k === "write") return [before, fileBlock(d, c, true, "  ")];
    if (k === "ask_user_question") return [before, askBlock(d, c, true, "  ")];
    return [before, outputBlock(d, c, "  ", k === "web_search" && (level === "inline" || level === "inline-until-done"))];
  }));

const expandedGroup = (d: Draw, group: readonly Call[]): string[] => {
  const rows = opened(d, group);
  if (group.filter((c) => levelOf(c.name) !== "hidden").length !== 1) {
    return [fit(d, summaryLine(d, group, true)), ...rows];
  }
  // Put the disclosure arrow in the first row's indent rather than repeating the tool name.
  const [first, ...rest] = rows;
  return first?.startsWith(d.pad + "  ")
    ? [d.pad + d.th.fg("accent", "▾ ") + first.slice(d.pad.length + 2), ...rest]
    : rows;
};

// Cap previews by display rows so wrapped output stays readable without filling the transcript.
const OUTPUT_ROWS = 12;
const READ_PREVIEW_ROWS = 3;
const outputRail = (th: Theme, last: boolean): string => th.fg("borderMuted", last ? "╰ " : "│ ");

// User shell commands have their own transcript component, outside the tool renderer API.
const mountUserShell = (getTheme: () => Theme | undefined): (() => void) => {
  const proto = BashExecutionComponent.prototype;
  const original = proto.render;
  const ownRender = Object.hasOwn(proto, "render");
  const render: typeof original = function (this: BashExecutionComponent, width) {
    const th = getTheme();
    const { colorKey, outputPad, contentContainer, loader } = this as unknown as {
      colorKey?: "bashMode" | "dim";
      outputPad?: number;
      contentContainer?: Container;
      loader?: Component;
    };
    if (!th || (colorKey !== "bashMode" && colorKey !== "dim") || outputPad === undefined ||
        !contentContainer?.children.length || width < 2 * outputPad + 3) {
      return original.call(this, width);
    }

    // Keep Pi's streaming, expansion, and status sections; only replace the frame and command row.
    const bodyWidth = width - 2;
    const rows = contentContainer.children.slice(1).flatMap((child) => {
      const lines = child.render(bodyWidth);
      const start = isDockBlank(lines[0]) ? 1 : 0;
      let end = lines.length;
      while (end > start && isDockBlank(lines[end - 1])) end--;
      const inset = child === loader ? 1 : outputPad;
      return lines.slice(start, end).map((line) => sliceByColumn(line, inset, bodyWidth - inset).trimEnd());
    });
    const d = { th, width, pad: " ".repeat(outputPad) };
    const prefix = colorKey === "dim" ? "!!" : "!";
    const command = stripTerminalSequences(this.getCommand()).replace(/[\r\n\t]+/g, " ");
    return [
      fit(d, `${th.fg(colorKey, styleOf("bash")[0])} ${th.bold(th.fg(colorKey, prefix))}  ${highlight(command, "bash")}`),
      ...rows.map((line, i) => fit(d, outputRail(th, i === rows.length - 1) + line)),
    ];
  };
  proto.render = render;
  return () => {
    if (proto.render !== render) return;
    if (ownRender) proto.render = original;
    else Reflect.deleteProperty(proto, "render");
  };
};

const outputBlock = (d: Draw, c: Call, indent: string, full = false): string[] => {
  const { th } = d;
  const output = stripTerminalSequences(c.output).trimEnd().replaceAll("\t", "  ");
  const room = Math.max(1, d.width - visibleWidth(d.pad + indent) - 2);
  const lines = output ? wrapTextWithAnsi(output, room) : [];
  const cap = kindOf(c.name) === "read" && c.status !== "fail" ? READ_PREVIEW_ROWS : OUTPUT_ROWS;
  const tail = full ? lines : lines.slice(-cap);
  const hidden = lines.length - tail.length;
  return [
    callHeader(d, c, indent),
    ...(hidden > 0 ? [fit(d, `${indent}${outputRail(th, false)}${th.fg("dim", `… ${hidden} earlier lines`)}`)] : []),
    ...tail.map((l, i) => fit(d, `${indent}${outputRail(th, i === tail.length - 1)}${th.fg(c.status === "fail" ? "error" : "muted", l)}`)),
  ];
};

// The calls of a live run. Collapsed, the finished ones fold into a summary and the one in flight is
// drawn by the working row; expanded, the one in flight also shows its output as it streams.
const runLines = (d: Draw, run: readonly Call[], expanded: boolean): string[] => {
  const done = run.filter((c) => !isActive(c));
  const visible = done.filter((c) => levelOf(c.name) !== "hidden");
  if (!expanded) return visible.length ? collapsedSummary(d, done) : [];
  const live = run.filter((c) => isActive(c) && levelOf(c.name) !== "hidden");
  return spaceBlocks([
    visible.length ? expandedGroup(d, done) : [],
    ...live.map((c) => outputBlock(d, c, "  ")),
  ]);
};

// Edit and write: header, then a delta-style unified diff with a gutter line down the whole block.
const fileBlock = (d: Draw, c: Call, expanded: boolean, indent = ""): string[] => {
  const { th } = d;
  const p = paletteFor(th);
  const kind = kindOf(c.name);
  const path = str(c.args.path) ?? str(c.args.file_path) ?? "";
  const { add, rem } = diffStats(c);
  const stats =
    c.status === "fail" ? "" : `  ${th.fg("success", `+${add}`)}${rem ? ` ${th.fg("error", `-${rem}`)}` : ""}`;
  const title = `${indent}${leadFor(th, c)} ${toolTitle(th, c)}  `;
  const right = rightOf(th, c);
  const room = leftRoom(d, right) - visibleWidth(d.pad + title + stats);
  const header = withRight(d, title + styledPath(th, shortPath(path, c.cwd), room) + stats, right);

  if (c.status === "fail") {
    const why = errorLine(c.output);
    return why ? [header, fit(d, `${indent}${th.fg("borderMuted", "╰ ")}${th.fg("error", why)}`)] : [header];
  }

  const lines: DiffLine[] =
    kind === "write"
      ? (str(c.args.content) ?? "")
          .replace(/\n$/, "")
          .split("\n")
          .map((code, i) => ({ kind: "+" as const, n: i + 1, code }))
      : parseDiff(str((c.details as { diff?: unknown } | undefined)?.diff) ?? "");
  if (!lines.length || (kind === "write" && !str(c.args.content))) return [header];

  const cap = kind === "write" ? config.writeLines : config.diffLines;
  const shown = expanded ? lines : lines.slice(0, cap);
  const more = lines.length - shown.length;
  const numWidth = Math.max(...shown.map((l) => (l.kind === "gap" ? 1 : String(l.n).length)));
  const lang = getLanguageFromPath(path);
  const emph = emphasis(shown);
  const gutterWidth = visibleWidth(d.pad + indent) + 2;

  const body = shown.map((l, i) => {
    const last = i === shown.length - 1 && more === 0;
    const gutter = `${indent}${th.fg("borderMuted", last ? "╰ " : "│ ")}`;
    if (l.kind === "gap") return fit(d, `${gutter}${th.fg("dim", "⋯".padStart(numWidth))}`);
    const code = highlight(l.code.replaceAll("\t", "  "), lang);
    if (l.kind === " ") {
      return fit(d, `${gutter}${th.fg("dim", String(l.n).padStart(numWidth))}   ${code}`);
    }
    const plus = l.kind === "+";
    const bg = plus ? p.plusBg : p.minusBg;
    const color = plus ? "success" : "error";
    const range = emph.get(i);
    const painted = range
      ? sliceByColumn(code, 0, range[0]) +
        underBg(sliceByColumn(code, range[0], range[1] - range[0]), plus ? p.plusEmph : p.minusEmph) +
        bg +
        sliceByColumn(code, range[1], Number.MAX_SAFE_INTEGER)
      : code;
    const text = `${th.bold(th.fg(color, String(l.n).padStart(numWidth)))} ${th.fg(color, l.kind)} ${painted}`;
    const room = Math.max(0, d.width - gutterWidth);
    const clipped = truncateToWidth(text, room, "…");
    const fill = " ".repeat(Math.max(0, room - visibleWidth(clipped)));
    return `${d.pad}${gutter}${underBg(clipped + fill, bg)}${RESET}`;
  });
  if (more > 0) {
    const hint = keyText("app.tools.expand");
    body.push(
      fit(d, `${indent}${th.fg("borderMuted", "╰ ")}${th.fg("dim", `… +${more} more lines${hint ? `  ${hint}` : ""}`)}`),
    );
  }
  return [header, ...body];
};

type AskAnswer = { questionIndex?: number; question?: string; answer?: string | null; selected?: string[]; notes?: string };

// Ask: compact answer receipts, with prompts and options underneath when expanded.
const askBlock = (d: Draw, c: Call, expanded: boolean, indent = ""): string[] => {
  const { th } = d;
  const questions = askQuestions(c.args);
  const details = c.details as { answers?: AskAnswer[]; cancelled?: boolean } | undefined;
  const head = withRight(
    d,
    `${indent}${leadFor(th, c)} ${toolTitle(th, c, "ask")}  ${th.fg("accent", summarize(c))}`,
    rightOf(th, c),
  );
  if (c.status === "fail") {
    const why = errorLine(c.output);
    return why ? [head, fit(d, `${indent}${th.fg("borderMuted", "╰ ")}${th.fg("error", why)}`)] : [head];
  }
  const answers = new Map((details?.cancelled ? [] : details?.answers ?? []).map((a, i) => [a.questionIndex ?? i, a] as const));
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
      rows.push(`${th.fg("toolDiffContext", label)}  ${th.fg("success", "✓")} ${th.fg("text", oneLine(text))}${a.notes ? th.fg("dim", `  · ${oneLine(a.notes)}`) : ""}`);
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
  return [
    head,
    ...rows.map((r, i) => fit(d, `${indent}${th.fg("borderMuted", i === rows.length - 1 ? "╰ " : "│ ")}${r}`)),
  ];
};

const highlight = (code: string, lang: string | undefined): string => {
  if (!lang) return code;
  try {
    return highlightCode(code, lang)[0] ?? code;
  } catch {
    return code;
  }
};

// Word emphasis for paired -/+ lines: the changed middle between a common prefix and suffix.
const emphasis = (lines: readonly DiffLine[]): Map<number, [number, number]> => {
  const out = new Map<number, [number, number]>();
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.kind !== "-") {
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.kind === "-") j++;
    let k = j;
    while (k < lines.length && lines[k]!.kind === "+") k++;
    const pairs = Math.min(j - i, k - j);
    for (let n = 0; n < pairs; n++) {
      const a = (lines[i + n] as { code: string }).code.replaceAll("\t", "  ");
      const b = (lines[j + n] as { code: string }).code.replaceAll("\t", "  ");
      let pre = 0;
      while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
      let suf = 0;
      while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
      const changedA = a.length - pre - suf;
      const changedB = b.length - pre - suf;
      // Mostly rewritten lines read better without word emphasis.
      if (Math.max(changedA, changedB) > 0.6 * Math.max(a.length, b.length)) continue;
      if (changedA > 0) out.set(i + n, [visibleWidth(a.slice(0, pre)), visibleWidth(a.slice(0, a.length - suf))]);
      if (changedB > 0) out.set(j + n, [visibleWidth(b.slice(0, pre)), visibleWidth(b.slice(0, b.length - suf))]);
    }
    i = k;
  }
  return out;
};

const standaloneBlock = (d: Draw, c: Call, expanded: boolean): string[] => {
  const kind = kindOf(c.name);
  if (kind === "ask_user_question") return askBlock(d, c, expanded);
  if (kind === "edit" || kind === "write") return fileBlock(d, c, expanded);
  return outputBlock(d, c, "", expanded && !isActive(c));
};

// What one tool row draws at frame time.
const drawRow = (id: string, d: Draw, expanded: boolean): string[] => {
  const self = calls.get(id);
  if (!self) return [];
  const level = levelOf(self.name);
  if (level === "persistent") {
    const thinking = expanded ? thoughts.get(id) : undefined;
    return spaceBlocks([thinking ? [thoughtRow(d, thinking, "")] : [], standaloneBlock(d, self, expanded)]);
  }
  const seg = segmentOf.get(id);
  const ids = seg?.ids ?? [id];
  const live = !seg || seg.index >= liveFrom;
  const resolve = (ids: readonly string[]): Call[] => ids.flatMap((i) => calls.get(i) ?? []);

  if (!live) {
    if (ids[0] !== id) return [];
    const group = resolve(ids);
    if (!group.some((c) => levelOf(c.name) !== "hidden")) return [];
    return expanded ? expandedGroup(d, group) : collapsedSummary(d, group);
  }

  if (showsLiveBlock(self)) return standaloneBlock(d, self, expanded);
  const run = liveGroups(ids).find((g) => g.includes(id)) ?? [id];
  if (run[0] !== id) return [];
  return runLines(d, resolve(run), expanded);
};

// ── components ──────────────────────────────────────────────────────────────────────────────────────

class Row implements Component {
  theme: Theme | undefined;
  expanded = false;
  pad = 1;

  readonly id: string;

  constructor(id: string) { this.id = id; }

  render(width: number): string[] {
    if (!this.theme) return [];
    return drawRow(this.id, { th: this.theme, width, pad: " ".repeat(this.pad) }, this.expanded);
  }

  invalidate(): void {}
}

const EMPTY = new Container();

const renderersFor = (name: string): ToolRenderers => ({
  renderShell: "self",
  renderCall: (_args, theme, context) => {
    const ctx = context as unknown as RenderCtx;
    noteContext(name, ctx);
    const row = context.lastComponent instanceof Row ? context.lastComponent : new Row(ctx.toolCallId);
    row.theme = theme;
    row.expanded = ctx.expanded;
    row.pad = ctx.outputPad;
    tick();
    return row;
  },
  renderResult: (result, _options, _theme, context) => {
    noteContext(name, context as unknown as RenderCtx, result);
    tick();
    return EMPTY;
  },
});

// Elapsed time in the working row while anything runs.
let timer: ReturnType<typeof setInterval> | undefined;
const tick = (): void => {
  if (agentRunning) startTimer();
  syncWorking();
};
const startTimer = (): void => {
  if (timer) return;
  timer = setInterval(() => {
    if (!agentRunning) return stopTimer();
    syncWorking();
    if (busy()) requestRender();
  }, 80);
};
const stopTimer = (): void => {
  if (timer) clearInterval(timer);
  timer = undefined;
};
let agentRunning = false;
let runStartedAt = 0;
let completedOutput = 0;
let completedOutputEstimated = false;
let liveOutput = 0;
let liveOutputEstimated = false;
const compactTokens = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const busy = (): boolean =>
  agentRunning && [...calls.values()].some(isActive);

// ── working row ─────────────────────────────────────────────────────────────────────────────────

type UI = ExtensionContext["ui"];
let ui: UI | undefined;
let workingText: string | undefined;

const inLiveSegment = (id: string): boolean => {
  const seg = segmentOf.get(id);
  return !seg || seg.index >= liveFrom;
};

const setLiveOutput = (message: Parameters<typeof estimateTokens>[0] & { role: "assistant" }): void => {
  const reported = message.usage.output;
  liveOutput = reported || estimateTokens(message);
  liveOutputEstimated = reported === 0 && liveOutput > 0;
};

// The clock and output count share the working row's prefix.
const runStats = (th: Theme): string => {
  const approx = completedOutputEstimated || liveOutputEstimated ? "~" : "";
  const count = compactTokens.format(completedOutput + liveOutput).toLowerCase();
  return th.fg("accent", `${RUN_ICON} ${duration(Date.now() - runStartedAt)}`) + sep(th) +
    th.fg("muted", `${approx}${count} tok`);
};

const rowWidth = (): number => Math.max(10, (process.stdout.columns || 80) - 6);

// The call in flight: a summary that gives way when the row is full, so its own time always shows.
const workingLine = (th: Theme, active: readonly Call[], room: number): string => {
  const c = active[0]!;
  const time = elapsed(c);
  const tail = time ? `${sep(th)}${th.fg("dim", time)}` : "";
  const kind = displayKind(c);
  const [icon, color] = styleOf(kind);
  const prefix = kind === "skill" ? th.fg(color, "skill: ") : "";
  const main = [
    `${th.fg(color, icon)} ${prefix}${summarize(c) ? styledSummary(th, c, "toolOutput") : th.fg(color, kind)}`,
    ...(active.length > 1 ? [th.fg("muted", `+${active.length - 1}`)] : []),
  ].join(sep(th));
  return truncateToWidth(main, Math.max(8, room - visibleWidth(tail)), "…") + tail;
};

// Show the call in flight in pi's working row, changing its text in place so nothing shifts.
const syncWorking = (): void => {
  if (!ui) return;
  const active = agentRunning
    ? [...calls.values()].filter((c) => isActive(c) && levelOf(c.name) === "minimal" && inLiveSegment(c.id))
    : [];
  const th = ui.theme;
  const stats = agentRunning ? runStats(th) : "";
  const prefix = stats + sep(th);
  const room = rowWidth() - visibleWidth(prefix);
  const next = active.length ? prefix + workingLine(th, active, room) : stats || undefined;
  if (next === workingText) return;
  workingText = next;
  ui.setWorkingMessage(next);
};

// ── working row placement ───────────────────────────────────────────────────────────────────────────
// Keep the live indicator in the editor dock, after the widgets and just above the composer.

type Node = {
  kind?: string;
  children?: Node[];
  childLines?: { children: readonly DockWidget[]; parts: Parameters<typeof spaceDockWidgets>[0]; lines: readonly string[] };
  render?: (width: number) => readonly string[];
};
const GAP_PATCHED = Symbol.for("quiet-tools.gap");
const WORKING_DOCKED = Symbol.for("quiet-tools.workingDocked");

const findParent = (root: Node, target: Node): { parent: Node; index: number } | undefined => {
  for (const [index, child] of (root.children ?? []).entries()) {
    if (child === target) return { parent: root, index };
    const deeper = findParent(child, target);
    if (deeper) return deeper;
  }
  return undefined;
};

// pi-subagents indents its status rows by two columns, which sets them apart from the footer under them.
// Rows in the area below the editor start at the left edge, like the footer.
const flushLeft = (below: Node): void => {
  const marked = below as Record<symbol, unknown>;
  if (!below.render || marked[GAP_PATCHED]) return;
  const render = below.render.bind(below);
  marked[GAP_PATCHED] = true;
  below.render = (width) => render(width).map((line) => (line.startsWith("  ") ? line.slice(2) : line));
};

const dockWorkingRow = (ui: UI | undefined): void => {
  if (!ui) return;
  // A widget below the editor draws no rows; its factory is the way to reach the root of the tree.
  ui.setWidget(
    "quiet-tools-gap",
    (tui) => {
      tuiHandle = tui;
      let disposed = false;
      let restore = () => {};
      const probe = {
        render: () => [],
        invalidate() {},
        dispose() { disposed = true; restore(); },
      };
      queueMicrotask(() => {
        if (disposed) return;
        // widgets below editor > editor > widgets above > status, as siblings in one container
        const below = findParent(tui as unknown as Node, probe);
        const row = below && findParent(tui as unknown as Node, below.parent);
        if (!row) return;
        flushLeft(below.parent);
        const siblings = row.parent.children ?? [];
        const above = siblings[row.index - 2];
        const status = siblings[row.index - 3];
        if (!above?.render || !status?.render || (status as Record<symbol, unknown>)[WORKING_DOCKED]) return;
        const renderWidgets = above instanceof Container && (above as Record<symbol, unknown>)[GAP_PATCHED]
          ? Container.prototype.render
          : above.render;
        delete (above as Record<symbol, unknown>)[GAP_PATCHED];
        const renderStatus = status.render;
        const marked = status as Record<symbol, unknown>;
        const isWorking = () => status.children?.length === 1 && status.children[0]?.kind === "working";
        marked[WORKING_DOCKED] = true;
        status.render = (width) => isWorking() ? [] : renderStatus.call(status, width);
        above.render = (width) => {
          let widgets = renderWidgets.call(above, width);
          const docked = isWorking();
          const layout = above.childLines;
          if (layout?.lines === widgets) {
            const order = orderDockWidgets(layout.children);
            const ordered = order?.map((index) => layout.parts[index]) ?? layout.parts;
            const children = order?.map((index) => layout.children[index]) ?? layout.children;
            const statusEndsWithGap = !docked && isDockBlank(renderStatus.call(status, width).at(-1));
            const parts = spaceDockWidgets(ordered, docked, statusEndsWithGap, children);
            if (parts !== layout.parts) {
              const lines = parts.flat();
              // Use the same widget positions for paint and mouse dispatch.
              above.childLines = { ...layout, children, parts, lines };
              widgets = lines;
            }
          }
          if (!docked) return widgets;
          const statusRows = renderStatus.call(status, width);
          const working = isDockBlank(statusRows[0]) ? statusRows.slice(1) : statusRows;
          const gap = working.length > 0 && !isDockBlank(working.at(-1)) ? [""] : [];
          return [...widgets, ...working, ...gap];
        };
        restore = () => {
          above.render = renderWidgets;
          status.render = renderStatus;
          delete marked[WORKING_DOCKED];
        };
      });
      return probe;
    },
    { placement: "belowEditor" },
  );
};

// ── wiring ──────────────────────────────────────────────────────────────────────────────────────────

const acpNudgeType = "acp-nudge";
const parseAcpNudge = (data: unknown) => {
  if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string") return;
  const [summary, tier, range] = oneLine(stripTerminalSequences(data.text)).replace(/^\[ACP nudge\]\s*/, "").split(" · ");
  if (summary) return { summary, tier, range, emergency: summary.startsWith("EMERGENCY ") };
};

export default function (pi: ExtensionAPI) {
  let thinkingUI: ReturnType<typeof mountInlineThinking> | undefined;
  let disposeUserShell: (() => void) | undefined;
  pi.registerToolRenderer((toolName, next) => (levelOf(toolName) === "native" ? next() : renderersFor(toolName)));
  pi.registerMessageRenderer<ProcessNotification>("ad-process:notification", renderProcessNotification);
  pi.registerEntryRenderer(acpNudgeType, (entry, { expanded }, th) => {
    const nudge = parseAcpNudge(entry.data);
    if (!nudge) return;
    const { summary, tier, range, emergency } = nudge;
    return {
      render: (width) => [truncateToWidth([
        ` ${th.fg(emergency ? "warning" : "dim", "ACP")}`,
        th.fg(emergency ? "warning" : "dim", summary),
        tier && th.fg("dim", tier),
        expanded && range && th.fg("dim", range),
      ].filter(Boolean).join(sep(th)), width, "…")],
      invalidate() {},
    };
  });
  pi.registerMarkdownTransformer((markdown) => {
    const delegates = compactDelegateNotification(markdown);
    if (delegates !== undefined) return delegates;
    const theme = ui?.theme;
    return compactImageLabels(markdown, (label) => theme
      ? theme.fg("mdCode", label) + theme.getFgAnsi("userMessageText")
      : label);
  }, { messageTypes: ["user"] });

  pi.on("session_start", (_event, ctx) => {
    config = readConfig((pi.getSettings() as Record<string, unknown>).quietTools);
    agentRunning = false;
    stopTimer();
    ui = ctx.hasUI ? ctx.ui : undefined;
    thinkingUI?.dispose();
    const thinkingLevel = levelOf("thinking");
    thinkingUI = ctx.mode === "tui" && thinkingLevel !== "native"
      ? mountInlineThinking(thinkingLevel, () => ui?.theme, () => ui?.getToolsExpanded() ?? false)
      : undefined;
    ui?.setHiddenThinkingLabel(thinkingUI ? "" : undefined);
    disposeUserShell?.();
    disposeUserShell = ctx.mode === "tui" && levelOf("bash") !== "native"
      ? mountUserShell(() => ui?.theme)
      : undefined;
    dockWorkingRow(ui);
    workingText = undefined;
    ingestBranch(ctx);
  });
  pi.on("session_shutdown", () => {
    thinkingUI?.dispose();
    thinkingUI = undefined;
    disposeUserShell?.();
    disposeUserShell = undefined;
  });
  pi.on("session_tree", (_event, ctx) => ingestBranch(ctx));
  pi.on("session_compact", (_event, ctx) => ingestBranch(ctx));

  pi.on("agent_start", () => {
    if (!agentRunning) {
      runStartedAt = Date.now();
      completedOutput = 0;
      completedOutputEstimated = false;
      liveOutput = 0;
      liveOutputEstimated = false;
    }
    agentRunning = true;
    startTimer();
    syncWorking();
    rebuild();
    liveFrom = segments.length;
  });
  pi.on("agent_settled", () => {
    agentRunning = false;
    liveFrom = Number.POSITIVE_INFINITY;
    for (const c of calls.values()) if (isActive(c)) c.status = "fail";
    thinkingUI?.fold();
    committed = committed.filter((item) => item !== LIVE_THINKING_BREAK);
    streaming = [];
    rebuild();
    stopTimer();
    syncWorking();
    requestRender();
    // The run's rows just collapsed. A differential render leaves the editor where the taller
    // transcript ended, mid-screen; a full redraw puts the transcript end, and the editor, at the bottom.
    tuiHandle?.requestRender(true);
  });

  pi.on("message_start", ({ message }) => {
    const m = message as MessageLike;
    if (message.role === "assistant") {
      streaming = itemsOfMessage(m, !!thinkingUI && agentRunning);
      setLiveOutput(message);
    } else committed.push(...itemsOfMessage(m));
    rebuild();
  });
  pi.on("message_update", ({ message }) => {
    const m = message as MessageLike;
    if (message.role !== "assistant") return;
    streaming = itemsOfMessage(m, !!thinkingUI && agentRunning);
    // Use a snapshot of this response, not the sum of its stream updates.
    setLiveOutput(message);
    rebuild();
    syncWorking();
  });
  pi.on("message_end", ({ message }) => {
    const m = message as MessageLike;
    if (message.role !== "assistant") return;
    committed.push(...itemsOfMessage(m, !!thinkingUI && agentRunning && levelOf("thinking") === "inline"));
    noteThought(m);
    if (agentRunning) {
      const hasUsage = message.usage.output > 0 || message.usage.totalTokens > 0;
      const output = hasUsage ? message.usage.output : estimateTokens(message);
      completedOutput += output;
      completedOutputEstimated ||= !hasUsage && output > 0;
    }
    liveOutput = 0;
    liveOutputEstimated = false;
    streaming = [];
    rebuild();
    syncWorking();
  });

  pi.on("tool_execution_start", (event) => {
    if (event.parentToolCallId) return;
    const c = calls.get(event.toolCallId);
    if (c) c.startedAt ??= Date.now();
    syncWorking();
  });
  pi.on("tool_execution_end", (event) => {
    if (event.parentToolCallId) return;
    const c = calls.get(event.toolCallId);
    if (!c) return;
    c.status = event.isError ? "fail" : "ok";
    if (event.durationMs !== undefined) c.durationMs = event.durationMs;
    syncWorking();
  });
}
