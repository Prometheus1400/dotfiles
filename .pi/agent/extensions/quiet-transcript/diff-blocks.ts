import { getLanguageFromPath, type Theme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, type Color, mixColors, sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { padEnd, underBackground } from "../lib/layout.ts";
import type { Call } from "./call-store.ts";
import { type Draw, errorLine, fit, highlight, kindOf, leftRoom, shortPath, str, styledPath, withRight } from "./draw.ts";
import { type SummaryContext, leadFor, rightOf, toolTitle } from "./summary.ts";

const RESET = "\x1b[0m";

type Palette = {
  readonly theme: Theme;
  readonly plusBg: string;
  readonly minusBg: string;
  readonly plusEmph: string;
  readonly minusEmph: string;
};

export type DiffLine = { readonly kind: "gap" } | { readonly kind: " " | "+" | "-"; readonly n: number; readonly code: string };

export const parseDiff = (diff: string): DiffLine[] =>
  diff.split("\n").flatMap((l): DiffLine[] => {
    const m = l.match(/^([ +-])\s*(\d+) (.*)$/);
    if (m) return [{ kind: m[1] as " " | "+" | "-", n: Number(m[2]), code: m[3]! }];
    return l.trim() === "..." ? [{ kind: "gap" }] : [];
  });

export const diffStats = (c: Call): { add: number; rem: number } => {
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

const paletteFor = (() => {
  let palette: Palette | undefined;
  return (theme: Theme): Palette => {
    if (palette?.theme === theme) return palette;
    const c = theme.colors as Readonly<Record<string, Color>>;
    const base = c.userMessageBg!;
    const mode = theme.getColorMode();
    const tint = (token: string, amount: number): string => backgroundAnsi(mixColors(base, c[token]!, amount, "srgb"), mode);
    palette = {
      theme,
      plusBg: tint("toolDiffAdded", 0.2),
      minusBg: tint("toolDiffRemoved", 0.2),
      plusEmph: tint("toolDiffAdded", 0.35),
      minusEmph: tint("toolDiffRemoved", 0.35),
    };
    return palette;
  };
})();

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

// Edit and write: header, then a delta-style unified diff with a gutter line down the whole block.
export const fileBlock = (ctx: SummaryContext, d: Draw, c: Call, expanded: boolean, indent = ""): string[] => {
  const { th } = d;
  const p = paletteFor(th);
  const kind = kindOf(c.name);
  const path = str(c.args.path) ?? str(c.args.file_path) ?? "";
  const { add, rem } = diffStats(c);
  const stats = c.status === "fail" ? "" : `  ${th.fg("success", `+${add}`)}${rem ? ` ${th.fg("error", `-${rem}`)}` : ""}`;
  const title = `${indent}${leadFor(ctx, th, c)} ${toolTitle(ctx, th, c)}  `;
  const right = rightOf(ctx, th, c);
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

  const cap = kind === "write" ? ctx.config.writeLines : ctx.config.diffLines;
  const shown = expanded ? lines : lines.slice(0, cap);
  const more = lines.length - shown.length;
  const numWidth = Math.max(...shown.map(l => (l.kind === "gap" ? 1 : String(l.n).length)));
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
        underBackground(sliceByColumn(code, range[0], range[1] - range[0]), plus ? p.plusEmph : p.minusEmph) +
        bg +
        sliceByColumn(code, range[1], Number.MAX_SAFE_INTEGER)
      : code;
    const text = `${th.bold(th.fg(color, String(l.n).padStart(numWidth)))} ${th.fg(color, l.kind)} ${painted}`;
    const room = Math.max(0, d.width - gutterWidth);
    const clipped = truncateToWidth(text, room, "…");
    return `${d.pad}${gutter}${underBackground(padEnd(clipped, room), bg)}${RESET}`;
  });
  if (more > 0) {
    const hint = d.keyText("app.tools.expand");
    body.push(fit(d, `${indent}${th.fg("borderMuted", "╰ ")}${th.fg("dim", `… +${more} more lines${hint ? `  ${hint}` : ""}`)}`));
  }
  return [header, ...body];
};
