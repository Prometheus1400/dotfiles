import { highlightCode, type Theme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { padEnd, tildePath } from "../lib/layout.ts";
import { inline } from "../lib/text.ts";

export type Layout = {
  readonly th: Theme;
  readonly width: number;
  readonly pad: string;
};

export type Draw = Layout & { readonly keyText: (id: "app.tools.expand") => string };

export type ToolStyle = readonly [icon: string, color: Parameters<Theme["fg"]>[0]];

const TOOL_STYLES: ReadonlyMap<string, ToolStyle> = new Map([
  ["bash", ["\ue795", "bashMode"]],
  ["read", ["\u{f0219}", "borderAccent"]],
  ["skill", ["\u{f00ba}", "accent"]],
  ["grep", ["\u{f0349}", "mdLink"]],
  ["find", ["\u{f0349}", "mdLink"]],
  ["ls", ["\u{f024b}", "borderAccent"]],
  ["edit", ["\u{f03eb}", "accent"]],
  ["write", ["\u{f0752}", "success"]],
  ["mcp", ["\u{f048d}", "toolTitle"]],
  ["codemode", ["\u{f031e}", "warning"]],
  ["process", ["\uf0ae", "bashMode"]],
  ["ask_user_question", ["\uf059", "accent"]],
  ["todo", ["\uf046", "accent"]],
  ["web_search", ["\u{f0349}", "accent"]],
  ["compress", ["\u{f0615}", "warning"]], // arrow-collapse
  ["decompress", ["\u{f0616}", "warning"]], // arrow-expand
  ["search_context", ["\u{f0349}", "accent"]],
  ["acp_status", ["\uf05a", "mdLink"]],
  ["acp_cache", ["\u{f01bc}", "mdLink"]],
  ["acp_rule", ["\u{f014d}", "mdLink"]],
  ["acp_delegate", ["\u{f06a9}", "bashMode"]],
  ["acp_delegate_wait", ["\u{f051b}", "bashMode"]],
  ["acp_delegate_cancel", ["\u{f073a}", "bashMode"]],
]);
const FALLBACK_STYLE: ToolStyle = ["\uf013", "borderAccent"];

export const THINK_ICON = "\u{f09d1}";
// Pi's loader frames at its 80ms interval, picked from elapsed time so the row needs no animation state.
const RUN_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export const runFrame = (elapsedMs: number): string => RUN_FRAMES[Math.floor(elapsedMs / 80) % RUN_FRAMES.length]!;
export const FAIL_ICON = "\u{f0156}";

export const kindOf = (name: string): string => (name.startsWith("mcp__") ? "mcp" : name);
export const styleOf = (kind: string): ToolStyle => TOOL_STYLES.get(kind) ?? FALLBACK_STYLE;

export const oneLine = inline;

export const outputRail = (th: Theme, last: boolean): string => th.fg("borderMuted", last ? "╰ " : "│ ");

export const sep = (th: Theme): string => th.fg("borderMuted", " · ");

export const fit = (d: Layout, line: string): string => truncateToWidth(d.pad + line, d.width, "…");

export const highlight = (code: string, lang: string | undefined): string => {
  if (!lang) return code;
  try {
    return highlightCode(code, lang)[0] ?? code;
  } catch {
    return code;
  }
};

export const shortPath = (p: string, cwd: string): string => (p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : tildePath(p));

export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// A failed call's most telling line: the first that looks like an error, else the last.
export const errorLine = (s: string): string => {
  const lines = s
    .split("\n")
    .map(l => l.replace(/\x1b\[[0-9;]*m/g, "").trim())
    .filter(Boolean);
  return oneLine(lines.find(l => /error|fail|✕|×|exception|denied|not found/i.test(l)) ?? lines.at(-1) ?? "");
};

export const styledPath = (th: Theme, path: string, room: number, range = ""): string => {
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

// The right-hand metadata is dropped when it would leave the header fewer than 10 columns.
const MIN_LEFT = 10;
const rightFits = (d: Draw, right: string): boolean => !!right && d.width - visibleWidth(right) - 2 >= MIN_LEFT;

export const leftRoom = (d: Draw, right: string): number => (rightFits(d, right) ? d.width - visibleWidth(right) - 2 : d.width);

// `left` with `right` flush against the right edge.
export const withRight = (d: Draw, left: string, right: string): string => {
  if (!rightFits(d, right)) return fit(d, left);
  const room = leftRoom(d, right);
  const head = truncateToWidth(d.pad + left, room, "…");
  return padEnd(head, room) + "  " + right;
};

// Pi retains the Markdown slots and their original padding; draw a rail at that position.
export const drawInlineThinking = (d: Layout, lines: readonly string[], streaming: boolean, thinkingRows = 4): string[] => {
  const { th, width, pad } = d;
  const tail = streaming ? lines.slice(lines.length - Math.min(lines.length, Math.max(0, thinkingRows))) : lines;
  return [
    fit(d, th.fg("thinkingMedium", `${THINK_ICON} thinking`)),
    ...(tail.length < lines.length ? [fit(d, outputRail(th, false) + th.fg("dim", "… earlier thinking"))] : []),
    ...tail.map((line, i) => fit(d, outputRail(th, i === tail.length - 1) + sliceByColumn(line, pad.length, width - pad.length - 2))),
  ];
};
