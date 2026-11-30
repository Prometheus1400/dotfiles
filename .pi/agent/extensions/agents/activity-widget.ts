import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { dockActivity } from "../composer-layout/roles.ts";
import type { ActivitySettings } from "./config.ts";
import { DELEGATE } from "./definitions.ts";
import { isLive, type LiveRun, type Run } from "./registry.ts";
import { singleLine } from "./text.ts";

const SPINNER = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];
const compactTokens = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const SEP = " · ";
const fit = (text: string, width: number) => width > 0 ? truncateToWidth(text, width) : "";

export const renderActivity = <Session>(
  runs: readonly LiveRun<Session>[], settings: ActivitySettings, width: number, height: number, frame: number, theme: Theme,
): string[] => {
  if (!runs.length || width <= 0 || height <= 0) return [];
  const visible = runs.slice(0, Math.min(3, Math.max(0, height - 1)));
  const overflow = visible.length < runs.length;
  if (overflow && visible.length === height - 1) visible.pop();
  const output: string[][] = visible.map(() => []);
  let available = Math.max(0, height - 1 - visible.length - Number(overflow));
  if (settings.outputLayout === "stacked") {
    for (let offset = 1; offset <= settings.stackedPreviewLines && available > 0; offset++) {
      for (const [index, run] of visible.entries()) {
        if (available <= 0) break;
        const line = run.state === "running" ? run.activity.output.at(-offset) : undefined;
        if (line) { output[index].unshift(line); available--; }
      }
    }
  }
  const rows = [theme.fg("accent", "Agents")];
  for (const [index, run] of visible.entries()) {
    const last = !overflow && index === visible.length - 1;
    const rail = theme.fg("borderMuted", last ? "╰ " : "│ ");
    const indent = last ? "  " : "│ ";
    const waiting = run.state === "waiting";
    const activity = "activity" in run ? run.activity : undefined;
    const mark = theme.fg(waiting ? "warning" : "text", waiting ? "? " : `${SPINNER[frame % SPINNER.length]} `);
    // The default agent is implied; only other definitions need naming.
    const agent = run.agent === DELEGATE.name ? "" : singleLine(run.agent);
    let status = waiting ? "waiting on supervisor" : singleLine(activity?.status ?? "starting");
    const model = singleLine(activity?.model ?? "");
    const effort = model && activity?.effort ? `/${activity.effort}` : "";
    const label = singleLine(run.label);
    const usage = activity?.outputTokens;
    const tokens = usage?.count ? `${usage.estimated ? "~" : ""}${compactTokens.format(usage.count).toLowerCase()} tok` : "";
    const bodyWidth = width - 2;
    const use = (...pieces: string[]) => pieces.reduce((sum, part) => sum + visibleWidth(part), 0);
    const essentials = () => use(mark, label, SEP, status);
    if (waiting && essentials() > bodyWidth) status = "needs reply";
    // Stable identity leads and the changing status trails. When space runs out, shed effort, then model, then tokens, then name.
    const layouts = [
      { identity: [agent, model + effort], tokens }, { identity: [agent, model], tokens },
      { identity: [agent], tokens }, { identity: [agent], tokens: "" }, { identity: [], tokens: "" },
    ].map(({ identity, tokens }) => ({ identity: identity.filter(Boolean), tokens }));
    const extra = ({ identity, tokens }: (typeof layouts)[number]) => use(...[...identity, tokens].filter(Boolean).map((field) => field + SEP));
    const layout = layouts.find((candidate) => essentials() + extra(candidate) <= bodyWidth) ?? { identity: [], tokens: "" };
    const { identity } = layout;
    const [name, modelField] = agent ? identity : ["", identity[0] ?? ""];
    const labelRoom = bodyWidth - use(mark, SEP, status) - extra(layout);
    const divider = theme.fg("dim", SEP);
    const lead = [
      ...(name ? [theme.bold(theme.fg("muted", name))] : []),
      ...(modelField ? [theme.fg("muted", modelField)] : []),
      ...(labelRoom > 0 ? [fit(label, labelRoom)] : []),
      ...(layout.tokens ? [theme.fg("muted", layout.tokens)] : []),
    ];
    const styleStatus = theme.fg(waiting ? "warning" : "text", status);
    let row = rail + mark + [...lead, styleStatus].join(divider);
    const inline = settings.outputLayout === "inline" && run.state === "running" ? run.activity.output.at(-1) : undefined;
    const room = width - use(row, SEP);
    if (inline && room >= Math.min(8, visibleWidth(inline))) row += divider + theme.fg("muted", fit(inline, room));
    rows.push(row);
    for (const [i, line] of output[index].entries()) {
      const prefix = indent + (i === output[index].length - 1 ? "╰ " : "│ ");
      rows.push(theme.fg("borderMuted", prefix) + theme.fg("muted", fit(line, width - 4)));
    }
  }
  if (overflow && rows.length < height) rows.push(theme.fg("borderMuted", "╰ ") + theme.fg("muted", `+${runs.length - visible.length} more`));
  return rows.map((row) => fit(row, width));
};

export const mountActivity = <Session>(ctx: ExtensionContext, registry: {
  snapshot(): readonly Run<Session>[];
  subscribe(listener: () => void): () => void;
}, settings: ActivitySettings) => {
  if (!ctx.hasUI) return () => {};
  const live = () => registry.snapshot().filter(isLive);
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let render: (() => void) | undefined;
  const redraw = () => {
    timer = undefined;
    const runs = live();
    if (ctx.mode !== "tui") {
      ctx.ui.setWidget("agents", runs.length ? runs.slice(0, 3).map((run) =>
        `${singleLine(run.agent)} · ${singleLine(run.label)} · ${run.state === "waiting" ? "waiting on supervisor" : run.state}`) : undefined);
      return;
    }
    if (runs.some((run) => run.state !== "waiting")) {
      frame++;
      timer = setTimeout(redraw, 100);
      timer.unref?.();
    }
    render?.();
  };
  if (ctx.mode === "tui") {
    ctx.ui.setWidget("agents", (tui, theme) => {
      render = () => tui.requestRender();
      return {
        [dockActivity]: true as const,
        invalidate() {},
        render: (width) => renderActivity(live(), settings, width, Math.floor(tui.terminal.rows / 3), frame, theme),
      };
    });
  }
  const unsubscribe = registry.subscribe(() => {
    if (timer !== undefined) return;
    timer = setTimeout(redraw, 30);
    timer.unref?.();
  });
  redraw();
  return () => { unsubscribe(); clearTimeout(timer); ctx.ui.setWidget("agents", undefined); };
};
