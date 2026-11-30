// /skills — browse skills loaded in this session.
// Read-only. Sources: ctx.getSystemPromptOptions().skills (what was loaded) and
// pi.getCommands() (whether /skill:<name> is invocable).
import type { ExtensionAPI, ExtensionCommandContext, Skill } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

type Status = "advertised" | "explicit-only";

interface Row {
  name: string;
  description: string;
  scope: string;
  source: string;
  filePath: string;
  status: Status;
  commandAvailable: boolean;
}

const VISIBLE_ROWS = 12;

// Strip ANSI escapes and control characters; collapse whitespace so labels stay on one line.
const clean = (text: string): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escapes
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const toRow = (skill: Skill, commandNames: ReadonlySet<string>): Row => ({
  name: clean(skill.name),
  description: clean(skill.description ?? ""),
  scope: skill.sourceInfo.scope,
  source: skill.sourceInfo.source,
  filePath: skill.filePath,
  status: skill.disableModelInvocation ? "explicit-only" : "advertised",
  commandAvailable: commandNames.has(`skill:${skill.name}`),
});

const byScopeThenName = (a: Row, b: Row) =>
  a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name);

const haystack = (row: Row) =>
  [row.name, row.description, row.scope, row.source, row.filePath, row.status].join(" ").toLowerCase();

const matchesQuery = (row: Row, query: string) => {
  const text = haystack(row);
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => text.includes(term));
};

const textOnly = (data: string) => !data.startsWith("\x1b") && [...data].every((c) => c >= " " && c !== "\x7f");

function plainTextDump(rows: readonly Row[]): string {
  const advertised = rows.filter((r) => r.status === "advertised").length;
  return [
    `Skills · ${advertised}/${rows.length} advertised to model`,
    ...rows.map((r) => `${r.status === "advertised" ? "●" : "○"} ${r.name} [${r.scope}] ${r.description}`),
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("skills", {
    description: "Browse skills loaded in this session",
    handler: async (args, ctx: ExtensionCommandContext) => {
      if (args.trim()) {
        ctx.ui.notify("/skills does not accept arguments; type to filter in the browser.", "warning");
        return;
      }

      const commandNames = new Set(pi.getCommands().map((c) => c.name));
      const rows = (ctx.getSystemPromptOptions().skills ?? [])
        .map((skill) => toRow(skill, commandNames))
        .sort(byScopeThenName);

      if (rows.length === 0) {
        ctx.ui.notify("No skills loaded in this session. Skills load from ~/.agents/skills, .agents/skills, and skill packages; run /reload after adding one.", "info");
        return;
      }

      if (!ctx.hasUI || ctx.mode !== "tui") {
        ctx.ui.notify(plainTextDump(rows), "info");
        return;
      }

      await ctx.ui.custom<undefined>((tui, theme, keybindings, done) => {
        let query = "";
        let selected = 0;
        let detail: Row | undefined;
        let cachedWidth: number | undefined;
        let cachedLines: string[] | undefined;

        const filtered = () => rows.filter((row) => matchesQuery(row, query));

        const invalidate = () => {
          cachedWidth = undefined;
          cachedLines = undefined;
        };
        const update = () => {
          invalidate();
          tui.requestRender();
        };

        const renderList = (width: number): string[] => {
          const matches = filtered();
          const advertised = rows.filter((r) => r.status === "advertised").length;
          const lines = [
            theme.fg("accent", `Skills · ${advertised}/${rows.length} advertised to model`),
            `Filter: ${query}_`,
            "",
          ];
          if (matches.length === 0) {
            lines.push(theme.fg("dim", "No matching skills"));
          } else {
            selected = Math.min(selected, matches.length - 1);
            const start = Math.max(0, Math.min(selected - Math.floor(VISIBLE_ROWS / 2), matches.length - VISIBLE_ROWS));
            matches.slice(start, start + VISIBLE_ROWS).forEach((row, offset) => {
              const index = start + offset;
              const cursor = index === selected ? "› " : "  ";
              const dot = row.status === "advertised" ? "●" : "○";
              const label = `${cursor}${dot} ${row.name}  [${row.scope}]  ${row.status}  ${row.description}`;
              lines.push(index === selected ? theme.fg("accent", label) : label);
            });
            if (matches.length > VISIBLE_ROWS) {
              lines.push(theme.fg("dim", `${selected + 1}/${matches.length}`));
            }
          }
          lines.push("", theme.fg("dim", "type to filter · ↑/↓ move · enter details · esc clear or close"));
          return lines.map((line) => truncateToWidth(line, width));
        };

        const renderDetail = (row: Row, width: number): string[] => {
          const lines = [
            theme.fg("accent", `Skill: ${row.name}`),
            "",
            `Status: ${row.status === "advertised" ? "advertised to model" : "explicit-only (not in system prompt)"}`,
            `Invoke: /skill:${row.name} ${row.commandAvailable ? "(available)" : "(not registered)"}`,
            `Scope: ${row.scope} · ${row.source}`,
            `File: ${row.filePath}`,
            "",
            ...wrapTextWithAnsi(row.description || "No description", width),
            "",
            theme.fg("dim", "esc back"),
          ];
          return lines.map((line) => truncateToWidth(line, width));
        };

        return {
          render(width: number): string[] {
            if (cachedLines && cachedWidth === width) return cachedLines;
            cachedWidth = width;
            cachedLines = detail ? renderDetail(detail, width) : renderList(width);
            return cachedLines;
          },
          handleInput(data: string): void {
            if (detail) {
              if (keybindings.matches(data, "tui.select.cancel") || keybindings.matches(data, "tui.select.confirm")) {
                detail = undefined;
                update();
              }
              return;
            }

            const matches = filtered();
            if (keybindings.matches(data, "tui.select.cancel")) {
              if (query) {
                query = "";
                selected = 0;
                update();
              } else {
                done(undefined);
              }
              return;
            }
            if (keybindings.matches(data, "tui.select.up") && matches.length > 0) {
              selected = (selected - 1 + matches.length) % matches.length;
              update();
              return;
            }
            if (keybindings.matches(data, "tui.select.down") && matches.length > 0) {
              selected = (selected + 1) % matches.length;
              update();
              return;
            }
            if (keybindings.matches(data, "tui.select.confirm")) {
              const row = matches[selected];
              if (row) {
                detail = row;
                update();
              }
              return;
            }
            if (data === "\x7f" || data === "\b") {
              query = query.slice(0, -1);
              selected = 0;
              update();
              return;
            }
            if (textOnly(data)) {
              query += data;
              selected = 0;
              update();
            }
          },
          invalidate,
        };
      });
    },
  });
}
