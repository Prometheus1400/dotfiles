// Codemode script view for quiet-transcript. Draws the script (formatted with prettier once its call is complete,
// syntax highlighted) and the nested tool calls under the codemode row's header. Highlights previews successful
// scripts on their own; Expanded shows the whole script, every nested call, and the full output.
// Standalone: delete this directory (or its entry in settings) and codemode rows go back to header plus output.
import { highlightCode, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { publishToolPresentation, type ToolBodyCall, type ToolBodyOptions } from "../quiet-transcript/api.ts";

const PRINT_WIDTH = 100;
const NESTED_CALLS = 8;

type Formatter = (code: string) => Promise<string>;

// prettier loads on first use; a missing install leaves scripts unformatted.
const loadFormatter = async (): Promise<Formatter | undefined> => {
  try {
    const [prettier, babel, estree] = await Promise.all([
      import("prettier/standalone"),
      import("prettier/plugins/babel"),
      import("prettier/plugins/estree"),
    ]);
    // Scripts use top-level await and return, so format them as an async function body.
    return async (code) => {
      const out = await prettier.format(`(async () => {\n${code}\n})`, {
        parser: "babel",
        plugins: [babel, estree],
        printWidth: PRINT_WIDTH,
        useTabs: true,
      });
      return out.trimEnd().split("\n").slice(1, -1)
        .map((line) => line.replace(/^\t+/, (tabs) => "  ".repeat(tabs.length - 1)))
        .join("\n");
    };
  } catch {
    return undefined;
  }
};

const formatted = new Map<string, string | null>();
let formatter: Promise<Formatter | undefined> | undefined;

// Formats in the background; rows pick the result up on a later frame.
const prefetch = (code: string): void => {
  if (formatted.has(code)) return;
  formatted.set(code, null);
  formatter ??= loadFormatter();
  void formatter
    .then((format) => format?.(code))
    .then((out) => { if (out !== undefined) formatted.set(code, out); }, () => {});
};

const scriptLines = (code: string): string[] => {
  const text = code.replace(/\r/g, "").replaceAll("\t", "  ").trimEnd();
  try {
    return highlightCode(text, "javascript");
  } catch {
    return text.split("\n");
  }
};

type Nested = { name?: string; args?: string; status?: string; durationMs?: number; error?: string };

// Nested args arrive as JSON: show a lone field's value, several as key=value.
const argsText = (raw: string): string => {
  let text = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const value = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
      const entries = Object.entries(parsed);
      text = entries.length === 1 ? value(entries[0]![1]) : entries.map(([k, v]) => `${k}=${value(v)}`).join("  ");
    }
  } catch {}
  return text.replace(/\s+/g, " ");
};

const nestedRow = (th: Theme, call: Nested): string => {
  const icon = call.status === "ok" ? th.fg("success", "✓")
    : call.status === "error" ? th.fg("error", "✗")
    : call.status === "cancelled" ? th.fg("muted", "⊘")
    : th.fg("warning", "…");
  const ms = call.durationMs;
  const time = ms === undefined ? "" : ` ${th.fg("dim", ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`)}`;
  const args = call.args ? ` ${th.fg("muted", argsText(call.args))}` : "";
  return `${icon} ${th.fg("toolTitle", call.name ?? "?")}${args}${time}`;
};

const body = (call: ToolBodyCall, { th, maxRows, view }: ToolBodyOptions): string[] => {
  const code = typeof call.args.code === "string" ? call.args.code : "";
  const rows: string[] = [];
  if (code.trim()) {
    // Half-written scripts do not parse, so formatting waits for the complete call.
    if (call.status !== "pending") prefetch(code);
    const lines = scriptLines(formatted.get(code) ?? code);
    const streaming = call.status === "pending";
    const cap = Math.max(1, maxRows - 1);
    if (lines.length <= maxRows) rows.push(...lines);
    else if (streaming) rows.push(th.fg("dim", `… ${lines.length - cap} earlier lines`), ...lines.slice(-cap));
    else rows.push(...lines.slice(0, cap), th.fg("dim", `… +${lines.length - cap} more lines`));
  }
  // Highlights previews only the script.
  if (view === "highlights") return rows;
  const nested = ((call.details as { calls?: Nested[] } | undefined)?.calls ?? []);
  const shown = Number.isFinite(maxRows) ? nested.slice(-NESTED_CALLS) : nested;
  if (rows.length && shown.length) rows.push("");
  if (shown.length < nested.length) rows.push(th.fg("dim", `… ${nested.length - shown.length} earlier calls`));
  rows.push(...shown.map((c) => nestedRow(th, c)));
  return rows;
};

export default function (pi: ExtensionAPI) {
  publishToolPresentation(pi.events, "codemode", { body, highlight: true });

  // Scripts are complete by the end of the assistant message, before they run.
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    for (const block of event.message.content) {
      if (block.type === "toolCall" && block.name === "codemode" && typeof block.arguments.code === "string") {
        prefetch(block.arguments.code);
      }
    }
  });
  pi.on("session_start", (_event, ctx) => {
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "message" || entry.message.role !== "assistant") continue;
      for (const block of entry.message.content) {
        if (block.type === "toolCall" && block.name === "codemode" && typeof block.arguments.code === "string") {
          prefetch(block.arguments.code);
        }
      }
    }
  });
}
