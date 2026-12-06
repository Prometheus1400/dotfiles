import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Input, fuzzyFilter, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { age } from "../lib/format.ts";
import { inline } from "../lib/text.ts";
import { publishComposerDecorator } from "./api.ts";
import { scopes, type ComposerConfig } from "./config.ts";
import { upTarget } from "./keys.ts";
import { createHistory, recent, userPrompt, type Prompt } from "./recall-history.ts";
import type { Queue } from "./queue.ts";

type Scope = (typeof scopes)[number];
type RecallConfig = ComposerConfig["recall"];
const promptAge = (time: number): string => (time ? age(time) : "");

async function pickPrompt(pi: ExtensionAPI, ctx: ExtensionContext, config: RecallConfig): Promise<string | undefined> {
  const session = ctx.sessionManager;
  const current = recent(session.getEntries().flatMap(entry => userPrompt(entry, ctx.cwd) ?? []));
  return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
    const search = new Input({ placeholder: "Search prompts…", placeholderStyle: text => theme.fg("dim", text) });
    const abort = new AbortController();
    const { signal } = abort;
    const history = createHistory(pi, ctx, current, config.readConcurrency, signal);
    const lists: Partial<Record<Scope, Prompt[]>> = { session: current };
    const pending = new Set<Scope>();
    const failed = new Set<Scope>();
    let scope: Scope = config.defaultScope;
    let repoLabel = "repo";
    let results = current;
    let index = 0;
    let previewOffset = 0;
    let previewLines: string[] = [];
    let previewPrompt: Prompt | undefined;
    let previewWidth = 0;
    let visiblePreviewLines = 0;

    const refresh = () => {
      results = fuzzyFilter(lists[scope] ?? current, search.getValue(), prompt => prompt.text);
      index = 0;
      previewOffset = 0;
      tui.requestRender();
    };
    const load = async (target: Scope) => {
      if (target === "session" || lists[target] || pending.has(target)) return;
      pending.add(target);
      failed.delete(target);
      try {
        const loaded = await history.load(target);
        if (!loaded.inRepo) repoLabel = "folder";
        lists[target] = loaded.prompts;
      } catch {
        failed.add(target);
      } finally {
        pending.delete(target);
        if (!signal.aborted && scope === target) refresh();
      }
    };

    void load(scope);
    return {
      get focused() {
        return search.focused;
      },
      set focused(value: boolean) {
        search.focused = value;
      },
      invalidate() {
        search.invalidate();
      },
      dispose() {
        abort.abort();
      },
      handleInput(data: string) {
        if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return done(undefined);
        if (keys.matches(data, "tui.select.confirm")) {
          const prompt = results[index];
          if (prompt) done(prompt.text);
          return;
        }
        if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
          scope = scopes[(scopes.indexOf(scope) + (matchesKey(data, "tab") ? 1 : 2)) % scopes.length] ?? scope;
          refresh();
          void load(scope);
        } else if (keys.matches(data, "tui.select.up") || keys.matches(data, "tui.select.down")) {
          index = Math.max(0, Math.min(results.length - 1, index + (keys.matches(data, "tui.select.up") ? -1 : 1)));
          previewOffset = 0;
        } else if (matchesKey(data, "shift+up") || matchesKey(data, "shift+down")) {
          const dy = Math.max(1, visiblePreviewLines) * (matchesKey(data, "shift+up") ? -1 : 1);
          previewOffset = Math.max(0, Math.min(previewLines.length - visiblePreviewLines, previewOffset + dy));
        } else {
          const before = search.getValue();
          search.handleInput(data);
          if (before !== search.getValue()) refresh();
        }
        tui.requestRender();
      },
      render(width: number): string[] {
        if (width < 4) return search.render(width);
        const inner = width - 2;
        const panel = (line: string) => {
          const fitted = truncateToWidth(line, inner);
          return theme.bg("userMessageBg", ` ${fitted}${" ".repeat(inner - visibleWidth(fitted))} `);
        };
        const name = scope === "repo" ? repoLabel : scope;
        const heading = theme.fg("accent", "Prompt history") + theme.fg("dim", `  ·  ${name}${pending.has(scope) ? "  ·  loading…" : ""}`);
        const rows = Math.max(1, Math.min(config.maxRows, Math.floor(tui.terminal.rows / 5)));
        const start = Math.max(0, Math.min(index - rows + 1, results.length - rows));
        const matches = results.slice(start, start + rows).map((prompt, i) => {
          const active = i + start === index;
          const summary = prompt.text.trimStart().split("\n", 1)[0]?.trimEnd() ?? "";
          const workspace = scope === "all" ? inline(basename(prompt.cwd) || prompt.cwd) : "";
          const meta = truncateToWidth([workspace, promptAge(prompt.time)].filter(Boolean).join(" · "), Math.floor(inner / 3));
          const label = truncateToWidth(summary.replaceAll("\t", " "), Math.max(0, inner - 2 - (meta ? visibleWidth(meta) + 2 : 0)));
          return (active ? theme.fg("accent", "› " + label) : "  " + label) + (meta ? theme.fg("dim", `  ${meta}`) : "");
        });
        if (!matches.length)
          matches.push(
            theme.fg(
              "dim",
              pending.has(scope) ? "Looking for prompts…" : failed.has(scope) ? "Could not read prompt history" : "No matching prompts",
            ),
          );
        const prompt = results[index];
        if (prompt !== previewPrompt || inner !== previewWidth) {
          previewPrompt = prompt;
          previewWidth = inner;
          previewLines = prompt ? wrapTextWithAnsi(prompt.text.replaceAll("\t", "  "), inner) : [];
        }
        visiblePreviewLines = tui.terminal.rows >= 16 ? Math.min(config.maxPreviewRows, Math.floor(tui.terminal.rows / 5)) : 0;
        const maxOffset = Math.max(0, previewLines.length - visiblePreviewLines);
        previewOffset = Math.min(maxOffset, previewOffset);
        const preview =
          visiblePreviewLines && previewLines.length
            ? ["", ...previewLines.slice(previewOffset, previewOffset + visiblePreviewLines).map(line => theme.fg("muted", line))]
            : [];
        const help = `↑↓ move  Tab scope  ↵  load  Esc close${visiblePreviewLines && maxOffset ? "  Shift+↑↓ preview" : ""}`;
        return [heading, ...search.render(inner), ...matches, ...preview, theme.fg("dim", help)].map(panel);
      },
    };
  });
}

export function registerRecall(pi: ExtensionAPI, config: () => RecallConfig, queue: Queue) {
  publishComposerDecorator(pi, {
    id: "prompt-recall",
    order: 20,
    attach(editor, ctx) {
      let pickerOpen = false;
      let active = true;
      const handleInput = editor.handleInput;
      const recallInput: typeof handleInput = data => {
        if (!matchesKey(data, "up") || upTarget(editor, queue.count(), true) !== "recall") {
          return handleInput.call(editor, data);
        }
        if (pickerOpen) return;
        pickerOpen = true;
        void pickPrompt(pi, ctx, config())
          .then(text => {
            if (active && text !== undefined && ctx.ui.getEditorText() === "") ctx.ui.setEditorText(text);
          })
          .catch(() => {
            if (active) ctx.ui.notify("Could not open prompt history", "error");
          })
          .finally(() => {
            pickerOpen = false;
          });
      };
      editor.handleInput = recallInput;
      return () => {
        active = false;
        if (editor.handleInput === recallInput) editor.handleInput = handleInput;
      };
    },
  });
}
