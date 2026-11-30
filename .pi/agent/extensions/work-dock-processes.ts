import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { publishDockProvider } from "./work-dock/api.ts";
import { openInspector, type InspectorBlock } from "./work-dock/inspector.ts";

type Process = { id: string; name: string; status: string; pid?: number; command?: string; cwd?: string; exitCode?: number | null };
type OutputLine = { text: string; type: "stdout" | "stderr" };
const live = new Set(["running", "terminating", "terminate_timeout"]);
const tailLines = 500;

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
    });
    const retry = setTimeout(() => {
      if (!received) refresh();
    }, 0);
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
    dispose = () => { clearTimeout(retry); offChanged(); off(); listeners.clear(); };
  });
  pi.on("session_shutdown", () => { dispose?.(); dispose = undefined; });
}
