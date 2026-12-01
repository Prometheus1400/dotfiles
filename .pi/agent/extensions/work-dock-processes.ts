import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { publishDockProvider } from "./work-dock/api.ts";
import { openInspector, type InspectorBlock } from "./work-dock/inspector.ts";
import { activityRows, renderProcessActivity } from "./work-dock/process-activity.ts";
import { dockActivity } from "./composer-layout/roles.ts";

type Process = { id: string; name: string; status: string; pid?: number; startTime?: number; endTime?: number | null; command?: string; cwd?: string; exitCode?: number | null };
type OutputLine = { text: string; type: "stdout" | "stderr" };
const live = new Set(["running", "terminating", "terminate_timeout"]);
const tailLines = 500;

type KillResult = { ok: true } | { ok: false; reason?: string };
type KillPayload = {
  id: string;
  signal: "SIGTERM" | "SIGKILL";
  timeoutMs: number;
  reply(result: KillResult): void;
};

function requestProcessStop(events: ExtensionAPI["events"], id: string, signal: KillPayload["signal"], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(false);
    }, timeoutMs + 2000);
    timer.unref?.();
    const reply = (result: KillResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result.ok) resolve(true);
      else reject(new Error(result.reason ?? "Could not kill process"));
    };
    try {
      events.emit("processes:command:kill", { id, signal, timeoutMs, reply } satisfies KillPayload);
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

export default function processesProvider(pi: ExtensionAPI) {
  let dispose: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    let processes: Process[] = [];
    let received = false;
    const listeners = new Set<() => void>();
    const apply = (data: unknown) => {
      if (!Array.isArray(data)) return;
      received = true;
      processes = data.filter((process): process is Process =>
        typeof process?.id === "string" && typeof process.name === "string" && typeof process.status === "string");
      for (const notify of listeners) notify();
    };
    const refresh = () => pi.events.emit("processes:request:list", { reply: apply });
    const offChanged = pi.events.on("processes:changed", refresh);
    refresh();
    const off = publishDockProvider(pi.events, {
      id: "processes", singular: "process", plural: "processes",
      snapshot: () => processes.filter(({ status }) => live.has(status)).map((process) => ({
        id: process.id, label: process.name, status: process.status.replaceAll("_", " "), secondary: "process",
        tone: process.status === "running" ? undefined : "warning",
      })),
      subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      async inspect(processId, viewContext) {
        const process = processes.find(({ id }) => id === processId);
        if (process) await inspect(process, viewContext);
      },
      async kill(processId) {
        const process = processes.find(({ id }) => id === processId);
        if (!process || !live.has(process.status)) return false;
        const force = process.status === "terminate_timeout";
        return requestProcessStop(pi.events, process.id, force ? "SIGKILL" : "SIGTERM", force ? 200 : 3000);
      },
    });
    const retry = setTimeout(() => {
      if (!received) refresh();
    }, 0);
    const offActivity = ctx.mode === "tui" ? mountActivity(ctx) : () => {};
    const inspect = (process: Process, viewContext: ExtensionContext) => {
      let output: InspectorBlock[] = [];
      let last = process;
      return openInspector(viewContext, {
        read() {
          const current = processes.find(({ id }) => id === process.id);
          if (current) last = current;
          const active = !!current && live.has(current.status);
          const status = current ? current.status.replaceAll("_", " ") +
            (typeof current.exitCode === "number" ? ` (${current.exitCode})` : "") : "no longer retained";
          return {
            title: `Process · ${process.name}`, status, live: active, output,
            tone: current?.status === "running" ? undefined : !current || active ? "warning" : current.exitCode === 0 ? "success" : "error",
            empty: "No process output yet",
            runtime: typeof last.startTime === "number" && (active || typeof last.endTime === "number")
              ? { startedAt: last.startTime, endedAt: active ? undefined : last.endTime ?? undefined } : undefined,
            details: [
              { text: `Process ID: ${process.id}${typeof last.pid === "number" ? ` · PID ${last.pid}` : ""}` },
              ...(last.cwd ? [{ text: `Workspace: ${last.cwd}` }] : []),
              ...(last.command ? [{ label: "Command", text: last.command, separate: true }] : []),
              { text: `Output shows up to the latest ${tailLines} log lines.`, tone: "muted", separate: true },
            ],
          };
        },
        subscribe(refresh) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const read = () => {
            timer = undefined;
            pi.events.emit("processes:request:combined_output", {
              id: process.id, tailLines,
              reply: (data: readonly OutputLine[] | undefined) => {
                if (data) output = data.map(({ type, text }) => type === "stderr" ? { text: `stderr · ${text}`, tone: "error" } : { text });
                refresh();
              },
            });
          };
          const offOutput = pi.events.on("processes:output_changed", (data) => {
            if ((data as { id?: string } | undefined)?.id === process.id && timer === undefined) timer = setTimeout(read, 60);
          });
          listeners.add(refresh);
          read();
          return () => { listeners.delete(refresh); offOutput(); clearTimeout(timer); };
        },
      });
    };
    dispose = () => { clearTimeout(retry); offChanged(); off(); offActivity(); listeners.clear(); };

    // A compact live row per running process under the transcript, like the agents widget.
    function mountActivity(context: ExtensionContext) {
      const lastLines = new Map<string, string>();
      let render: (() => void) | undefined;
      let ticker: ReturnType<typeof setInterval> | undefined;
      const sync = () => {
        const showing = activityRows(processes).length > 0;
        if (showing && !ticker) {
          ticker = setInterval(sync, 1000);
          ticker.unref?.();
        } else if (!showing && ticker) {
          clearInterval(ticker);
          ticker = undefined;
        }
        for (const id of lastLines.keys()) if (!processes.some((process) => process.id === id)) lastLines.delete(id);
        for (const { id, status } of processes) {
          if (live.has(status) && !lastLines.has(id)) {
            lastLines.set(id, "");
            pi.events.emit("processes:request:combined_output", { id, tailLines: 1, reply: (data: readonly OutputLine[] | undefined) => {
              const text = data?.at(-1)?.text;
              if (text && !lastLines.get(id)) { lastLines.set(id, text); render?.(); }
            } });
          }
        }
        render?.();
      };
      const offOutput = pi.events.on("processes:output_changed", (data) => {
        const { id, appendedText } = (data ?? {}) as { id?: string; appendedText?: readonly OutputLine[] };
        const text = appendedText?.findLast((line) => line.text.trim())?.text;
        if (!id || !text) return;
        lastLines.set(id, text);
        render?.();
      });
      listeners.add(sync);
      context.ui.setWidget("processes", (tui, theme) => {
        render = () => tui.requestRender();
        return {
          [dockActivity]: true as const,
          invalidate() {},
          render: (width: number) => renderProcessActivity(processes, (id) => lastLines.get(id), width, Date.now(), theme),
        };
      });
      sync();
      return () => {
        listeners.delete(sync);
        offOutput();
        clearInterval(ticker);
        context.ui.setWidget("processes", undefined);
      };
    }
  });
  pi.on("session_shutdown", () => { dispose?.(); dispose = undefined; });
}
