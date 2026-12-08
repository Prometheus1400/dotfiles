// /skills — browse skills loaded in this session.
// Read-only. Sources: ctx.getSystemPromptOptions().skills (what was loaded) and
// pi.getCommands() (whether /skill:<name> is invocable).
import type { ExtensionAPI, ExtensionCommandContext, Skill } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { inline } from "./lib/text.ts";
import { clampSelection, moveSelection, windowStart } from "./lib/list.ts";
import { group, int, readSettings, section } from "./lib/settings.ts";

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

export const settings = section("skillsList", group({ maxRows: int(12, "Maximum visible skills in the browser", { min: 1 }) }));

const toRow = (skill: Skill, commandNames: ReadonlySet<string>): Row => ({
  name: inline(skill.name),
  description: inline(skill.description ?? ""),
  scope: skill.sourceInfo.scope,
  source: skill.sourceInfo.source,
  filePath: skill.filePath,
  status: skill.disableModelInvocation ? "explicit-only" : "advertised",
  commandAvailable: commandNames.has(`skill:${skill.name}`),
});

const byScopeThenName = (a: Row, b: Row) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name);

const haystack = (row: Row) => [row.name, row.description, row.scope, row.source, row.filePath, row.status].join(" ").toLowerCase();

const matchesQuery = (row: Row, query: string) => {
  const text = haystack(row);
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(term => text.includes(term));
};

const textOnly = (data: string) => !data.startsWith("\x1b") && [...data].every(c => c >= " " && c !== "\x7f");

function plainTextDump(rows: readonly Row[]): string {
  const advertised = rows.filter(r => r.status === "advertised").length;
  return [
    `Skills · ${advertised}/${rows.length} advertised to model`,
    ...rows.map(r => `${r.status === "advertised" ? "●" : "○"} ${r.name} [${r.scope}] ${r.description}`),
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

      const { maxRows } = readSettings(pi, settings, ctx);
      const commandNames = new Set(pi.getCommands().map(c => c.name));
      const rows = (ctx.getSystemPromptOptions().skills ?? []).map(skill => toRow(skill, commandNames)).sort(byScopeThenName);

      if (rows.length === 0) {
        ctx.ui.notify(
          "No skills loaded in this session. Skills load from ~/.agents/skills, .agents/skills, and skill packages; run /reload after adding one.",
          "info",
        );
        return;
      }

      if (!ctx.hasUI || ctx.mode !== "tui") {
        ctx.ui.notify(plainTextDump(rows), "info");
        return;
      }

      await ctx.ui.custom<undefined>((tui, theme, keybindings, done) => {
        // Hints show the keys the user configured, the same ones handleInput matches.
        const keyOf = (id: Parameters<typeof keybindings.getKeys>[0]) => keybindings.getKeys(id).join("/");
        let query = "";
        let selected = 0;
        let detail: Row | undefined;
        let cachedWidth: number | undefined;
        let cachedLines: string[] | undefined;

        const filtered = () => rows.filter(row => matchesQuery(row, query));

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
          const advertised = rows.filter(r => r.status === "advertised").length;
          const lines = [theme.fg("accent", `Skills · ${advertised}/${rows.length} advertised to model`), `Filter: ${query}_`, ""];
          if (matches.length === 0) {
            lines.push(theme.fg("dim", "No matching skills"));
          } else {
            selected = clampSelection(selected, matches.length);
            const start = windowStart(selected, matches.length, maxRows);
            matches.slice(start, start + maxRows).forEach((row, offset) => {
              const index = start + offset;
              const cursor = index === selected ? "› " : "  ";
              const dot = row.status === "advertised" ? "●" : "○";
              const label = `${cursor}${dot} ${row.name}  [${row.scope}]  ${row.status}  ${row.description}`;
              lines.push(index === selected ? theme.fg("accent", label) : label);
            });
            if (matches.length > maxRows) {
              lines.push(theme.fg("dim", `${selected + 1}/${matches.length}`));
            }
          }
          lines.push(
            "",
            theme.fg(
              "dim",
              `type to filter · ${keyOf("tui.select.up")}/${keyOf("tui.select.down")} move · ${keyOf("tui.select.confirm")} details · ${keyOf("tui.select.cancel")} clear or close`,
            ),
          );
          return lines.map(line => truncateToWidth(line, width));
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
            theme.fg("dim", `${keyOf("tui.select.cancel")} back`),
          ];
          return lines.map(line => truncateToWidth(line, width));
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
              selected = moveSelection(selected, -1, matches.length, "wrap");
              update();
              return;
            }
            if (keybindings.matches(data, "tui.select.down") && matches.length > 0) {
              selected = moveSelection(selected, 1, matches.length, "wrap");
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
