// A compact live row per running process in the composer dock, like the subagents widget.
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { dockActivity } from "../composer-layout/roles.ts";
import { RAIL_CELLS, renderRail } from "../lib/rail.ts";
import { inline } from "../lib/text.ts";
import { startTicker } from "../lib/tui.ts";
import { formatElapsed } from "./inspector.ts";
import { decodeOutputChange, isLive, requestOutput, type Process } from "./process-events.ts";
import type { ProcessView } from "./process-inspector.ts";

export type ActivityProcess = Pick<Process, "id" | "name" | "status" | "startTime">;

const SEP = " · ";

type Row = { process: ActivityProcess; kind: "running" | "stopping" };

/** Live processes, oldest first. Finished ones leave the widget at once; the process tool already reports how they ended. */
export const activityRows = (processes: readonly ActivityProcess[]): Row[] =>
  processes
    .flatMap((process): Row[] =>
      process.status === "running"
        ? [{ process, kind: "running" }]
        : process.status === "terminating" || process.status === "terminate_timeout"
          ? [{ process, kind: "stopping" }]
          : [],
    )
    .sort((a, b) => (a.process.startTime ?? 0) - (b.process.startTime ?? 0));

export const renderProcessActivity = (
  processes: readonly ActivityProcess[],
  lastLine: (id: string) => string | undefined,
  width: number,
  now: number,
  theme: Theme,
  maxRows = 3,
  height = Number.POSITIVE_INFINITY,
): string[] => {
  const rows = activityRows(processes);
  if (!rows.length || width <= 4 || height <= 0) return [];
  const visible = rows.slice(0, Math.min(maxRows, Math.max(0, height - 1)));
  if (visible.length < rows.length && visible.length === height - 1) visible.pop();
  const room = width - RAIL_CELLS;
  const divider = theme.fg("dim", SEP);
  const entries = visible.map(({ process, kind }) => {
    const stopping = kind === "stopping";
    const mark = stopping ? theme.fg("warning", "◌ ") : theme.fg("success", "● ");
    const elapsed = typeof process.startTime === "number" ? formatElapsed(now - process.startTime) : "";
    const facts = [...(stopping ? [theme.fg("warning", "stopping")] : []), ...(elapsed ? [theme.fg("muted", elapsed)] : [])];
    const tail = facts.length ? divider + facts.join(divider) : "";
    let body = mark + truncateToWidth(process.name, Math.max(1, room - visibleWidth(mark + tail)), "…") + tail;
    const line = inline(lastLine(process.id) ?? "");
    const space = room - visibleWidth(body + SEP);
    if (line && space >= 8) body += divider + theme.fg("dim", truncateToWidth(line, space, "…"));
    return { body };
  });
  return renderRail(theme, "Processes", entries, rows.length - visible.length, width, height);
};

export function mountProcessActivity(
  events: ExtensionAPI["events"],
  ctx: ExtensionContext,
  view: ProcessView & { list(): readonly Process[] },
  maxRows: number,
): () => void {
  const lastLines = new Map<string, string>();
  let render: (() => void) | undefined;
  let stopTicker: (() => void) | undefined;
  const sync = () => {
    const processes = view.list();
    const showing = activityRows(processes).length > 0;
    if (showing) stopTicker ??= startTicker(1000, sync);
    else if (stopTicker) {
      stopTicker();
      stopTicker = undefined;
    }
    for (const id of lastLines.keys()) if (!processes.some(process => process.id === id)) lastLines.delete(id);
    for (const process of processes) {
      if (!isLive(process) || lastLines.has(process.id)) continue;
      lastLines.set(process.id, "");
      requestOutput(events, process.id, 1, lines => {
        const text = lines?.at(-1)?.text;
        if (text && !lastLines.get(process.id)) {
          lastLines.set(process.id, text);
          render?.();
        }
      });
    }
    render?.();
  };
  const offOutput = events.on("processes:output_changed", data => {
    const change = decodeOutputChange(data);
    const text = change?.appended.findLast(line => line.text.trim())?.text;
    if (!change || !text) return;
    lastLines.set(change.id, text);
    render?.();
  });
  const offList = view.subscribe(sync);
  ctx.ui.setWidget("processes", (tui, theme) => {
    render = () => tui.requestRender();
    return {
      [dockActivity]: true as const,
      invalidate() {},
      render: (width: number) =>
        renderProcessActivity(view.list(), id => lastLines.get(id), width, Date.now(), theme, maxRows, Math.floor(tui.terminal.rows / 3)),
    };
  });
  sync();
  return () => {
    offList();
    offOutput();
    stopTicker?.();
    ctx.ui.setWidget("processes", undefined);
  };
}
