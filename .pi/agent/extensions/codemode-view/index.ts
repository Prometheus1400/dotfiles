// Codemode script view for quiet-transcript. Draws the script (formatted with prettier once its call is complete,
// syntax highlighted) and the nested tool calls under the codemode row's header.
// Standalone: delete this directory (or its entry in settings) and codemode rows go back to header plus output.
import { highlightCode, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { publishToolPresentation, type ToolBodyCall, type ToolBodyOptions } from "../quiet-transcript/api.ts";
import { flag, group, int, readSettings, section, type Config } from "../lib/settings.ts";
import { formatGeneration, formattedScript, prefetch } from "./format.ts";

/** `settings.json` → `codemodeView`. */
export const codemodeSettings = section(
  "codemodeView",
  group({
    format: flag(true, "Format complete scripts with prettier"),
    printWidth: int(100, "Line width prettier formats scripts to", { min: 40 }),
    nestedCalls: int(8, "Nested tool calls listed under a live script; Expanded lists all", { min: 0 }),
    expandedScriptRows: int(4, "Script rows shown in Expanded, including the omission row", { min: 1 }),
  }),
);
type CodemodeConfig = Config<typeof codemodeSettings>;

// Results open with a "Script completed|failed" / "Wall time" / "Output:" header. A collapsed script shows only an
// error its result leads with, such as one a script caught and returned as text.
const SCRIPT_HEADER = /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:\n+/;
const ERROR_LINE = /^(?:[A-Z]\w*)?Error\b/;
const scriptError = (output: string): string => {
  const text = output.replace(SCRIPT_HEADER, "");
  return ERROR_LINE.test(text) ? text : "";
};

const scriptLines = (code: string): string[] => {
  const text = code.replace(/\r/g, "").replaceAll("\t", "  ").trimEnd();
  try {
    return highlightCode(text, "javascript");
  } catch {
    return text.split("\n");
  }
};

type Nested = { name: string; args?: string; status?: string; durationMs?: number; error?: string };
type NestedMetadata = { readonly name: string; readonly failed: boolean; readonly error?: string };

const nestedCalls = (details: unknown): Nested[] => (details as { calls?: Nested[] } | undefined)?.calls ?? [];
const nestedMetadata = (details: unknown): readonly NestedMetadata[] =>
  nestedCalls(details).map(({ name, status, error }) => ({
    name,
    failed: status === "error",
    ...(error === undefined ? {} : { error }),
  }));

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
  const icon =
    call.status === "ok"
      ? th.fg("success", "✓")
      : call.status === "error"
        ? th.fg("error", "✗")
        : call.status === "cancelled"
          ? th.fg("muted", "⊘")
          : th.fg("warning", "…");
  const ms = call.durationMs;
  const time = ms === undefined ? "" : ` ${th.fg("dim", ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`)}`;
  const args = call.args ? ` ${th.fg("muted", argsText(call.args))}` : "";
  return `${icon} ${th.fg("toolTitle", call.name ?? "?")}${args}${time}`;
};

const body = (
  config: CodemodeConfig,
  call: ToolBodyCall,
  { th, maxRows, view }: ToolBodyOptions,
  format: (code: string) => void,
): string[] => {
  const code = typeof call.args.code === "string" ? call.args.code : "";
  const rows: string[] = [];
  if (code.trim()) {
    // Half-written scripts do not parse, so formatting waits for the complete call.
    if (call.status !== "pending") format(code);
    const lines = scriptLines(formattedScript(code) ?? code);
    if (view === "expanded") {
      const scriptRows = Math.max(1, Math.min(config.expandedScriptRows, maxRows));
      if (lines.length <= scriptRows) rows.push(...lines);
      else rows.push(...lines.slice(0, scriptRows - 1), th.fg("dim", `… +${lines.length - scriptRows + 1} more lines`));
    } else {
      const streaming = call.status === "pending";
      const cap = Math.max(1, maxRows - 1);
      if (lines.length <= maxRows) rows.push(...lines);
      else if (streaming) rows.push(th.fg("dim", `… ${lines.length - cap} earlier lines`), ...lines.slice(-cap));
      else rows.push(...lines.slice(0, cap), th.fg("dim", `… +${lines.length - cap} more lines`));
    }
  }
  const nested = nestedCalls(call.details);
  const shown = view === "expanded" ? nested : Number.isFinite(maxRows) ? nested.slice(nested.length - config.nestedCalls) : nested;
  if (rows.length && shown.length) rows.push("");
  if (shown.length < nested.length) rows.push(th.fg("dim", `… ${nested.length - shown.length} earlier calls`));
  rows.push(...shown.map(c => nestedRow(th, c)));
  return rows;
};

export default function (pi: ExtensionAPI) {
  const config = readSettings(pi, codemodeSettings);
  const format = (code: string) => {
    if (config.format) prefetch(code, config.printWidth);
  };
  publishToolPresentation(pi.events, "codemode", {
    collapsedOutput: { rows: 1, text: scriptError },
    body: (call, options) => body(config, call, options, format),
    nested: nestedMetadata,
    revision: ({ code }) => (typeof code === "string" ? formatGeneration(code) : 0),
  });

  // Scripts are complete by the end of the assistant message, before they run.
  pi.on("message_end", event => {
    if (event.message.role !== "assistant") return;
    for (const block of event.message.content) {
      if (block.type === "toolCall" && block.name === "codemode" && typeof block.arguments.code === "string") {
        format(block.arguments.code);
      }
    }
  });
  pi.on("session_start", (_event, ctx) => {
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "message" || entry.message.role !== "assistant") continue;
      for (const block of entry.message.content) {
        if (block.type === "toolCall" && block.name === "codemode" && typeof block.arguments.code === "string") {
          format(block.arguments.code);
        }
      }
    }
  });
}
