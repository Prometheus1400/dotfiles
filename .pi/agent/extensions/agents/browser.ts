import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, truncateToWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { createInspector, inspectorOverlay, openInspector, type InspectorBlock, type InspectorSnapshot } from "../work-dock/inspector.ts";
import type { Definition } from "./definitions.ts";
import { isLive, type Run } from "./registry.ts";
import type { ChildSession } from "./run.ts";
import { singleLine } from "./text.ts";

export const runStatus = (run: Run<ChildSession>) => {
  switch (run.state) {
    case "running": return singleLine(run.activity.status);
    case "waiting": return "waiting on supervisor";
    default: return run.state;
  }
};
type RunSource = {
  snapshot(): readonly Run<ChildSession>[];
  subscribe(listener: () => void): () => void;
};

const readRun = (source: RunSource, id: string): InspectorSnapshot => {
  const runs = source.snapshot();
  const run = runs.find((entry) => entry.id === id);
  if (!run) return { title: "Agent", status: "no longer retained", live: false, output: [], details: [], empty: "This run is no longer retained" };
  const parent = runs.find(({ id }) => id === run.parentId);
  const activity = "activity" in run ? run.activity : undefined;
  const output: InspectorBlock[] = ("session" in run ? run.session.transcript() : []).flatMap((entry, index): InspectorBlock[] => {
    if (index === 0 && entry.role === "user" && entry.text === run.task) return [];
    if (entry.role === "tool") return [{ label: `${entry.isError ? "Failed tool" : "Tool"} · ${entry.name}`,
      text: entry.text, tone: entry.isError ? "error" : "toolOutput", separate: true }];
    return [{ label: entry.role === "user" ? "Parent" : "Agent", text: entry.text, separate: true }];
  });
  if (run.state === "waiting") output.push({ label: "Supervisor question", text: [run.question.text, run.question.context].filter(Boolean).join("\n\n"), separate: true });
  if (run.state === "failed" || run.state === "stopped") {
    if (activity?.output.length) output.push({ label: "Last output", text: activity.output.join("\n") });
    if (run.state === "failed") output.push({ label: "Error", text: run.error, tone: "error", separate: true });
  }
  return {
    title: `Agent · ${run.label}`, status: runStatus(run), live: isLive(run), output,
    tone: run.state === "failed" ? "error" : run.state === "waiting" || run.state === "stopped" ? "warning" : run.state === "done" ? "success" : undefined,
    empty: isLive(run) ? "Waiting for agent output…" : "No agent output",
    details: [
      { text: `Definition: ${run.agent}` },
      ...(activity?.model ? [{ text: `Model: ${activity.model}${activity.effort ? ` · ${activity.effort}` : ""}` }] : []),
      ...(parent ? [{ text: `Parent: ${parent.label}` }] : []),
      { text: `Run ID: ${run.id}` }, { text: `Workspace: ${run.cwd}` },
      { label: "Task", text: run.task, separate: true },
    ],
  };
};

export const inspectAgent = (ctx: ExtensionContext, source: RunSource, id: string) => ctx.mode === "tui"
  ? openInspector(ctx, { read: () => readRun(source, id), subscribe: source.subscribe }) : undefined;

export const browseAgents = async (ctx: ExtensionContext, source: RunSource & {
  definitions: ReadonlyMap<string, Definition>;
}) => {
  if (!ctx.hasUI) return;
  if (ctx.mode !== "tui") {
    ctx.ui.notify([...source.snapshot().map((run) => `${singleLine(run.label)} · ${run.agent} · ${runStatus(run)}`),
      ...[...source.definitions.values()].map((def) => `${def.name} · ${singleLine(def.description)}`)].join("\n"));
    return;
  }
  let off: (() => void) | undefined;
  try {
    await ctx.ui.custom<void>((tui, theme, _keys, done) => {
      let tab: "runs" | "agents" = "runs";
      let inspector: ReturnType<typeof createInspector> | undefined;
      let selected = 0;
      off = source.subscribe(() => inspector ? inspector.refresh() : tui.requestRender());
      const definitions = [...source.definitions.values()];
      return {
        invalidate() { inspector?.invalidate(); },
        handleMouse(event: TuiMouseEvent) { return inspector?.handleMouse(event); },
        handleInput(data: string) {
          if (inspector) return inspector.handleInput(data);
          if (isKeyRelease(data)) return;
          if (matchesKey(data, "escape")) return done(undefined);
          if (matchesKey(data, "left") || matchesKey(data, "right") || matchesKey(data, "tab")) {
            tab = tab === "runs" ? "agents" : "runs";
            selected = 0;
          } else if (matchesKey(data, "up")) selected--;
          else if (matchesKey(data, "down")) selected++;
          else if (tab === "runs" && matchesKey(data, "enter")) {
            const id = source.snapshot()[selected]?.id;
            if (id) inspector = createInspector({ read: () => readRun(source, id), theme,
              height: () => tui.terminal.rows, render: () => tui.requestRender(),
              back() { inspector = undefined; tui.requestRender(); },
            });
          }
          tui.requestRender();
        },
        render(width: number) {
          if (inspector) return inspector.render(width);
          const runs = source.snapshot();
          const height = Math.max(3, Math.min(24, Math.floor(tui.terminal.rows * 0.86)));
          const dim = (text: string) => theme.fg("dim", text);
          const labels = tab === "runs" ? runs.map((run) => `${singleLine(run.label)} · ${runStatus(run)} · ${run.agent}`)
            : definitions.map((def) => `${def.name} · ${singleLine(def.description)}`);
          selected = Math.max(0, Math.min(selected, labels.length - 1));
          const limit = Math.max(1, height - 4);
          const start = Math.max(0, Math.min(labels.length - limit, selected - Math.floor(limit / 2)));
          const choice = tab === "agents" ? definitions[selected] : undefined;
          const parent = tab === "runs" ? runs.find(({ id }) => id === runs[selected]?.parentId) : undefined;
          const title = theme.fg("accent", "/agents") + dim(" · ") +
            (tab === "runs" ? theme.fg("accent", "[Runs]") + "  " + dim("Agents") : dim("Runs") + "  " + theme.fg("accent", "[Agents]"));
          const rows = labels.slice(start, start + limit).map((text, index) => (index + start === selected ? theme.fg("accent", "› ") : "  ") + text);
          return [title, ...(rows.length ? rows : [theme.fg("muted", "No runs yet")]),
            ...(choice ? [theme.fg("muted", singleLine(choice.source))] : parent ? [theme.fg("muted", `Child of ${singleLine(parent.label)}`)] : []),
            dim(`←→ view · ↑↓ move${tab === "runs" ? " · Enter transcript" : ""} · Esc close`),
          ].map((line) => truncateToWidth(line, width));
        },
      };
    }, inspectorOverlay);
  } finally { off?.(); }
};
