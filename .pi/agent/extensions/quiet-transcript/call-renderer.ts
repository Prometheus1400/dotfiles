import { getLanguageFromPath, highlightCode, type Theme } from "@earendil-works/pi-coding-agent";
import {
  backgroundAnsi,
  type Color,
  mixColors,
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import type { ToolBodyView, ToolPresentation } from "./api.ts";
import { type Call, type CallView, isActive, type Status } from "./call-store.ts";
import { fitSummaryDetails, useGroupedView } from "./collapsed-view.ts";
import { type Config, toolLevel, type ToolView } from "./config.ts";
import { cleanNotificationField } from "./notification-heading.ts";

type Layout = {
  readonly th: Theme;
  readonly width: number;
  readonly pad: string;
};

type Draw = Layout & { readonly keyText: (id: "app.tools.expand") => string };

const DEFAULT_HIGHLIGHTS: ReadonlySet<string> = new Set(["edit", "write", "ask_user_question"]);
const compactTokens = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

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

// Cap previews by display rows so wrapped output stays readable without filling the transcript.
const OUTPUT_ROWS = 12;
const READ_PREVIEW_ROWS = 3;
const HIGHLIGHT_ROWS = 6;
const SHORT_OUTPUT_ROWS = 5;
const outputRail = (th: Theme, last: boolean): string => th.fg("borderMuted", last ? "╰ " : "│ ");

const sep = (th: Theme): string => th.fg("borderMuted", " · ");

const fit = (d: Layout, line: string): string => truncateToWidth(d.pad + line, d.width, "…");

const highlight = (code: string, lang: string | undefined): string => {
  if (!lang) return code;
  try {
    return highlightCode(code, lang)[0] ?? code;
  } catch {
    return code;
  }
};

// Pi retains the Markdown slots and their original padding; draw a rail at that position.
export const drawInlineThinking = (d: Layout, lines: readonly string[], streaming: boolean): string[] => {
  const { th, width, pad } = d;
  const tail = streaming ? lines.slice(-4) : lines;
  return [
    fit(d, th.fg("thinkingMedium", `${THINK_ICON} thinking`)),
    ...(tail.length < lines.length ? [fit(d, outputRail(th, false) + th.fg("dim", "… earlier thinking"))] : []),
    ...tail.map((line, i) => fit(d, outputRail(th, i === tail.length - 1) + sliceByColumn(line, pad.length, width - pad.length - 2))),
  ];
};

export const drawUserShell = (d: Layout, color: "dim" | "bashMode", command: string, rows: readonly string[]): string[] => {
  const { th } = d;
  const prefix = color === "dim" ? "!!" : "!";
  const text = stripTerminalSequences(command).replace(/[\r\n\t]+/g, " ");
  return [
    fit(d, `${th.fg(color, styleOf("bash")[0])} ${th.bold(th.fg(color, prefix))}  ${highlight(text, "bash")}`),
    ...rows.map((line, i) => fit(d, outputRail(th, i === rows.length - 1) + line)),
  ];
};

export const createCallRenderer = (
  config: Config,
  transcript: CallView,
  toolPresentations: ReadonlyMap<string, ToolPresentation>,
  now = Date.now,
) => {
  const levelOf = (name: string) => toolLevel(config, name);
  const showsLiveBlock = (c: Call): boolean => {
    const level = levelOf(c.name);
    return level === "inline" ||
      (level === "inline-until-done" && (isActive(c) || transcript.isRecent(c.id, config.inlineKeep)));
  };

  // Standalone blocks split the compact runs on either side.
  const splitGroups = (ids: readonly string[], isBlock: (c: Call) => boolean): string[][] => {
    const out: string[][] = [];
    let run: string[] | undefined;
    for (const id of ids) {
      const call = transcript.getCall(id);
      if (call && isBlock(call)) {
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

  const callStyle = (c: Call): ToolStyle => {
    const fallback = styleOf(kindOf(displayKind(c)));
    const presentation = toolPresentations.get(c.name);
    return presentation ? [cleanNotificationField(presentation.icon) || fallback[0], presentation.color ?? fallback[1]] : fallback;
  };
  const toolLabel = (c: Call, fallback = displayKind(c)): string => cleanNotificationField(toolPresentations.get(c.name)?.label) || fallback;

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
  const displayKind = (c: Call): string => toolPresentations.has(c.name) ? c.name : skillName(c) ? "skill" : kindOf(c.name);
  const groupKey = (c: Call): string => toolPresentations.has(c.name) ? `tool:${c.name}` : `kind:${displayKind(c)}`;
  const readRange = (a: Call["args"]): string =>
    a.offset || a.limit ? `:${a.offset ?? 1}${a.limit ? `+${a.limit}` : ""}` : "";

  type AskQuestion = { header?: string; question?: string; options?: { label?: string; description?: string }[] };

  const askQuestions = (args: Call["args"]): AskQuestion[] =>
    Array.isArray(args.questions) ? args.questions : [];

  const customSummary = (c: Call): string | undefined => {
    try {
      const summary = toolPresentations.get(c.name)?.summarize?.(c.args, c.cwd);
      return typeof summary === "string" ? cleanNotificationField(summary) : undefined;
    } catch {
      return undefined;
    }
  };

  const defaultSummary = (c: Call): string => {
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

  const summarize = (c: Call): string => customSummary(c) ?? defaultSummary(c);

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

  const statusColor = (s: Status): "bashMode" | "success" | "error" =>
    s === "ok" ? "success" : s === "fail" ? "error" : "bashMode";

  const leadFor = (th: Theme, c: Call): string => {
    const status = statusColor(c.status);
    const [icon, color] = callStyle(c);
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

  const toolTitle = (th: Theme, c: Call, label = toolLabel(c)): string =>
    th.bold(th.fg(c.status === "fail" ? "error" : callStyle(c)[1], label));

  const elapsed = (c: Call): string | undefined =>
    c.durationMs !== undefined
      ? duration(c.durationMs)
      : c.startedAt !== undefined
        ? duration(now() - c.startedAt)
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
    const custom = customSummary(c);
    const text = custom ?? defaultSummary(c);
    if (!text) return "";
    if (custom !== undefined) return th.fg(color, text);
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

  const LINE_COUNTED = new Set(["bash", "read", "grep", "find", "ls", "codemode", "mcp", "process", "agent"]);

  const lineCount = (s: string): number => s.split("\n").filter((l) => l.trim()).length;
  const lineLabel = (count: number): string => `${count} ${count === 1 ? "line" : "lines"}`;

  // The right column of an opened row: output size, then time taken.
  const rightOf = (th: Theme, c: Call): string => {
    const k = kindOf(c.name);
    const size = c.status !== "fail" && LINE_COUNTED.has(k) && c.output ? lineLabel(lineCount(c.output)) : "";
    return th.fg("dim", [size, elapsed(c)].filter(Boolean).join(" · "));
  };

  const callHeader = (d: Draw, c: Call, indent: string, withSummary = true): string => {
    const { th } = d;
    const title = `${indent}${leadFor(th, c)} ${toolTitle(th, c)}`;
    const meta = metaOf(c);
    const tail = meta ? th.fg("error", `  · ${meta}`) : "";
    const right = rightOf(th, c);
    const separator = displayKind(c) === "skill" ? ": " : "  ";
    const room = leftRoom(d, right) - visibleWidth(d.pad + title + tail + separator);
    const summary = withSummary ? styledSummary(th, c, "toolDiffContext", room) : "";
    const args = summary ? separator + summary : "";
    return withRight(d, title + args + tail, right);
  };

  // A shell call's header shows the whole command, wrapped under where it starts.
  // Outside Expanded the command shows at most COMMAND_ROWS rows. The rail runs down the continuation rows and ends
  // on the last one when no output follows.
  const COMMAND_ROWS = 2;
  const wrappedCommandHeader = (d: Draw, c: Call, indent: string, full: boolean, more: boolean): string[] => {
    const { th } = d;
    const title = `${indent}${leadFor(th, c)} ${toolTitle(th, c)}  `;
    const meta = metaOf(c);
    const tail = meta ? th.fg("error", `  · ${meta}`) : "";
    const right = rightOf(th, c);
    const command = stripTerminalSequences(str(c.args.command) ?? "").trim().replaceAll("\t", "  ");
    const room = leftRoom(d, right) - visibleWidth(d.pad + title);
    if (!command || room < 8) return [callHeader(d, c, indent)];
    const wrapped = command.split("\n").flatMap((line) => wrapTextWithAnsi(highlight(line, "bash"), room));
    const rows = full || wrapped.length <= COMMAND_ROWS ? wrapped : wrapped.slice(0, COMMAND_ROWS);
    if (rows.length < wrapped.length) rows[rows.length - 1] = truncateToWidth(rows.at(-1)!, room - 2, "") + th.fg("dim", " …");
    const align = " ".repeat(Math.max(0, visibleWidth(title) - visibleWidth(indent) - 2));
    const lines = rows.map((row, i) => {
      const last = i === rows.length - 1;
      const text = row + (last ? tail : "");
      return i === 0
        ? withRight(d, title + text, right)
        : fit(d, `${indent}${outputRail(th, last && !more)}${align}${text}`);
    });
    // In Expanded a blank rail row separates a multi-row command from its output, as for codemode.
    return full && rows.length > 1 && more ? [...lines, fit(d, `${indent}${outputRail(th, false)}`)] : lines;
  };

  const summaryTitle = (th: Theme, icon: string, label?: string): string =>
    th.fg("muted", label ? `${icon} ${label}` : icon);

  const summaryCount = (th: Theme, count: number): string => th.fg("dim", ` ${count}`);

  const toolChips = (th: Theme, group: readonly Call[]): string[] => {
    const counts = new Map<string, { call: Call; count: number }>();
    for (const c of group) {
      const k = displayKind(c);
      if ((k === "edit" || k === "write") && !toolPresentations.has(c.name)) continue;
      const key = groupKey(c);
      const item = counts.get(key);
      if (item) item.count++;
      else counts.set(key, { call: c, count: 1 });
    }
    return [...counts.values()].map(({ call, count: n }) => {
      const k = displayKind(call);
      const [icon] = callStyle(call);
      const skill = k === "skill" && n === 1 ? skillName(call) : undefined;
      const label = toolLabel(call, skill ? `skill: ${skill}` : k === "ask_user_question" ? "ask" : k);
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

  const thoughtCount = (group: readonly Call[]): number =>
    group.reduce((n, c) => n + (transcript.getThought(c.id) ? 1 : 0) + (transcript.getThoughtAfter(c.id) ? 1 : 0), 0);

  const summaryLine = (d: Draw, entries: readonly Call[], open: boolean): string => {
    const { th } = d;
    const group = entries.filter((c) => levelOf(c.name) !== "hidden");
    const fails = group.filter((c) => c.status === "fail").length;
    const ms = group.reduce((t, c) => t + (c.durationMs ?? 0), 0);
    const thinks = thoughtCount(group);
    const parts = [
      ...(thinks ? [summaryTitle(th, THINK_ICON) + summaryCount(th, thinks)] : []),
      ...fileChips(th, group.filter((c) => !toolPresentations.has(c.name))),
      ...toolChips(th, group),
      ...(fails ? [th.fg("error", `${FAIL_ICON} ${fails} failed`)] : []),
      ...(ms ? [th.fg("dim", duration(ms))] : []),
    ];
    const lead = th.fg("accent", open ? "▾ " : "▸ ");
    return lead + parts.join(sep(th));
  };

  const groupedDetails = (th: Theme, kind: string, calls: readonly Call[]): string[] => {
    const usesCustomSummary = calls.some((c) => toolPresentations.get(c.name)?.summarize);
    if ((kind === "edit" || kind === "write") && !usesCustomSummary) return fileChips(th, calls, false);
    const clean = (label: string) => oneLine(stripTerminalSequences(label));
    if ((kind === "read" || kind === "ls") && !usesCustomSummary) {
      const paths = [...new Set(calls.map((c) => {
        const path = str(c.args.path) ?? str(c.args.file_path) ?? (kind === "ls" ? "." : "");
        return path && (clean(shortPath(path, c.cwd)).replace(/\/+$/, "") || "/");
      }).filter(Boolean))];
      return [...uniqueSuffixes(paths).values()].map((label) => th.fg("toolOutput", label || "/"));
    }
    return [...new Set(calls.map((c) => clean(summarize(c))).filter(Boolean))].map((label) => th.fg("toolOutput", label));
  };

  const foldedThinkingRow = (d: Draw, count: number): string => {
    const { th } = d;
    return fit(d, th.fg("accent", "▸ ") + summaryTitle(th, THINK_ICON, "thinking") + summaryCount(th, count));
  };

  const groupedSummary = (d: Draw, group: readonly Call[]): string[] => {
    const { th } = d;
    const byKind = new Map<string, Call[]>();
    for (const c of group) {
      if (levelOf(c.name) === "hidden") continue;
      const key = groupKey(c);
      const row = byKind.get(key);
      if (row) row.push(c);
      else byKind.set(key, [c]);
    }
    const thinks = thoughtCount(group);
    const thinking = thinks ? [foldedThinkingRow(d, thinks)] : [];
    const rows = [...byKind.values()].map((calls, index) => {
      const first = calls[0]!;
      const kind = displayKind(first);
      const [icon] = callStyle(first);
      const singleSkill = kind === "skill" && calls.length === 1 ? skillName(first) : undefined;
      const label = toolLabel(first, singleSkill ? `skill: ${singleSkill}` : kind === "ask_user_question" ? "ask" : kind);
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
      const think = transcript.getThought(c.id);
      const before = think ? [thoughtRow(d, think, "  ")] : [];
      const thinkAfter = transcript.getThoughtAfter(c.id);
      const after = thinkAfter ? [thoughtRow(d, thinkAfter, "  ")] : [];
      const level = levelOf(c.name);
      if (level === "hidden") return [before, after];
      if (k === "edit" || k === "write") return [before, fileBlock(d, c, true, "  "), after];
      if (k === "ask_user_question") return [before, askBlock(d, c, true, "  "), after];
      return [before, outputBlock(d, c, "  ", hasBody(c) || (k === "web_search" && (level === "inline" || level === "inline-until-done"))), after];
    }));

  // Put the disclosure arrow in the first row's indent rather than repeating the tool name.
  const openedLead = (d: Draw, rows: string[]): string[] => {
    const [first, ...rest] = rows;
    return first?.startsWith(d.pad + "  ")
      ? [d.pad + d.th.fg("accent", "▾ ") + first.slice(d.pad.length + 2), ...rest]
      : rows;
  };

  const expandedGroup = (d: Draw, group: readonly Call[]): string[] => {
    const rows = opened(d, group);
    return group.filter((c) => levelOf(c.name) !== "hidden").length === 1
      ? openedLead(d, rows)
      : [fit(d, summaryLine(d, group, true)), ...rows];
  };

  const BODY_ROWS = 12;
  const hasBody = (c: Call): boolean => !!toolPresentations.get(c.name)?.body;
  const bodyOf = (th: Theme, c: Call, view: ToolBodyView): readonly string[] => {
    try {
      const maxRows = view === "expanded" ? Number.POSITIVE_INFINITY : BODY_ROWS;
      return toolPresentations.get(c.name)?.body?.(c, { th, maxRows, view }) ?? [];
    } catch {
      return [];
    }
  };

  const outputBlock = (
    d: Draw, c: Call, indent: string, full = false, maxRows?: number, view: ToolBodyView = full ? "expanded" : "live",
  ): string[] => {
    const { th } = d;
    const body = bodyOf(th, c, view);
    // A successful call with a body previews only the body in Highlights.
    const output = view === "highlights" && body.length && c.status !== "fail" ? "" : stripTerminalSequences(c.output).trimEnd().replaceAll("\t", "  ");
    const room = Math.max(1, d.width - visibleWidth(d.pad + indent) - 2);
    const lines = output ? wrapTextWithAnsi(output, room) : [];
    const kind = kindOf(c.name);
    const cap = maxRows ?? (kind === "read" && c.status !== "fail" ? READ_PREVIEW_ROWS
      : kind === "bash" || kind === "codemode" ? SHORT_OUTPUT_ROWS : OUTPUT_ROWS);
    // Expanded bash shows the whole command and the tail of its output.
    const tail = full && kind !== "bash" ? lines : lines.slice(-(full ? OUTPUT_ROWS : cap));
    const hidden = lines.length - tail.length;
    // A blank rail row separates the body from the output.
    const rest = tail.length || hidden > 0;
    const bodyRows = [...body, ...(body.length && rest ? [""] : [])].map((l, i, all) =>
      fit(d, `${indent}${outputRail(th, i === all.length - 1 && !rest)}${l}`));
    return [
      // The body draws the call itself, so the header skips its one-line summary.
      ...(kind === "bash" && !body.length
        ? wrappedCommandHeader(d, c, indent, full, tail.length > 0)
        : [callHeader(d, c, indent, !body.length)]),
      ...bodyRows,
      ...(hidden > 0 ? [fit(d, `${indent}${outputRail(th, false)}${th.fg("dim", `… ${hidden} earlier lines`)}`)] : []),
      ...tail.map((l, i) => fit(d, `${indent}${outputRail(th, i === tail.length - 1)}${th.fg(c.status === "fail" ? "error" : "muted", l)}`)),
    ];
  };

  const shouldHighlight = (c: Call): boolean => c.status === "fail" || (c.status === "ok" && (
    config.highlights.get(c.name) ?? toolPresentations.get(c.name)?.highlight ?? DEFAULT_HIGHLIGHTS.has(c.name)
  ));

  const highlightBlock = (d: Draw, c: Call, indent = ""): string[] => {
    const kind = kindOf(c.name);
    if (c.status === "ok") {
      if (kind === "edit" || kind === "write") return fileBlock(d, c, false, indent);
      if (kind === "ask_user_question") return askBlock(d, c, false, indent);
    }
    return outputBlock(d, c, indent, false, HIGHLIGHT_ROWS, "highlights");
  };

  // Preserve chronology by folding only consecutive calls between previews.
  const highlightedGroup = (d: Draw, group: readonly Call[]): string[] => {
    const blocks: string[][] = [];
    let folded: Call[] = [];
    const flush = () => {
      if (folded.length) blocks.push(collapsedSummary(d, folded));
      folded = [];
    };
    for (const c of group) {
      const level = levelOf(c.name);
      if (level === "hidden" || level === "native") continue;
      if (!shouldHighlight(c)) {
        folded.push(c);
        continue;
      }
      flush();
      const preview = openedLead(d, highlightBlock(d, c, "  "));
      blocks.push([
        ...(transcript.getThought(c.id) ? [foldedThinkingRow(d, 1)] : []),
        ...preview,
        ...(transcript.getThoughtAfter(c.id) ? [foldedThinkingRow(d, 1)] : []),
      ]);
    }
    flush();
    return spaceBlocks(blocks);
  };

  // In nonexpanded views only finished calls leave the working row; Expanded also streams outputs.
  const runLines = (d: Draw, run: readonly Call[], view: ToolView): string[] => {
    const done = run.filter((c) => !isActive(c));
    const visible = done.filter((c) => levelOf(c.name) !== "hidden");
    if (view !== "expanded") return view === "highlights" ? highlightedGroup(d, done) : visible.length ? collapsedSummary(d, done) : [];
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
      const hint = d.keyText("app.tools.expand");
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
  const drawCall = (id: string, d: Draw, view: ToolView): string[] => {
    const self = transcript.getCall(id);
    if (!self) return [];
    const level = levelOf(self.name);
    const expanded = view === "expanded";
    const standalone = () => view === "highlights" && shouldHighlight(self)
      ? highlightBlock(d, self)
      : standaloneBlock(d, self, expanded);
    if (level === "persistent") {
      const thinking = expanded ? transcript.getThought(id) : undefined;
      return spaceBlocks([thinking ? [thoughtRow(d, thinking, "")] : [], standalone()]);
    }
    const seg = transcript.getSegment(id);
    const ids = seg?.ids ?? [id];
    const live = seg?.live ?? true;
    const getCalls = (ids: readonly string[]): Call[] => ids.flatMap((i) => transcript.getCall(i) ?? []);

    if (!live) {
      if (ids[0] !== id) return [];
      const group = getCalls(ids);
      if (!group.some((c) => levelOf(c.name) !== "hidden")) return [];
      if (expanded) return expandedGroup(d, group);
      return view === "highlights" ? highlightedGroup(d, group) : collapsedSummary(d, group);
    }

    if (showsLiveBlock(self)) return standalone();
    const run = splitGroups(ids, showsLiveBlock).find((g) => g.includes(id)) ?? [id];
    if (run[0] !== id) return [];
    return runLines(d, getCalls(run), view);
  };

  // The call in flight: a summary that gives way when the row is full, so its own time always shows.
  const workingLine = (th: Theme, active: readonly Call[], room: number): string => {
    const c = active[0]!;
    const time = elapsed(c);
    const tail = time ? `${sep(th)}${th.fg("dim", time)}` : "";
    const [icon, color] = callStyle(c);
    const prefix = displayKind(c) === "skill" ? th.fg(color, "skill: ") : "";
    const main = [
      `${th.fg(color, icon)} ${prefix}${styledSummary(th, c, "toolOutput") || th.fg(color, toolLabel(c))}`,
      ...(active.length > 1 ? [th.fg("muted", `+${active.length - 1}`)] : []),
    ].join(sep(th));
    return truncateToWidth(main, Math.max(8, room - visibleWidth(tail)), "…") + tail;
  };

  type RunStats = { readonly elapsedMs: number; readonly tokens: number; readonly estimated: boolean };

  const drawWorkingRow = (th: Theme, stats: RunStats, active: readonly Call[], width: number): string => {
    const count = compactTokens.format(stats.tokens).toLowerCase();
    const prefix = th.fg("accent", `${RUN_ICON} ${duration(stats.elapsedMs)}`) + sep(th)
      + th.fg("muted", `${stats.estimated ? "~" : ""}${count} tok`);
    if (!active.length) return prefix;
    const lead = prefix + sep(th);
    return lead + workingLine(th, active, width - visibleWidth(lead));
  };

  return { drawCall, drawWorkingRow };
};
