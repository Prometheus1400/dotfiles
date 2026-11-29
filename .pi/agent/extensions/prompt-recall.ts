import { readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CustomEditor, SessionManager, getAgentDir, type ExtensionAPI, type ExtensionContext, type FileEntry } from "@earendil-works/pi-coding-agent";
import { Input, fuzzyFilter, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

const scopes = ["session", "repo", "all"] as const;
type Scope = (typeof scopes)[number];
type Prompt = { text: string; cwd: string; time: number };

const clean = (text: string) => stripTerminalSequences(text).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const singleLine = (text: string) => text.replace(/\s+/g, " ").trim();

function userPrompt(entry: FileEntry, cwd: string): Prompt | undefined {
  if (entry?.type !== "message" || entry.message?.role !== "user") return;
  const { content, timestamp } = entry.message;
  const text = clean(typeof content === "string" ? content : Array.isArray(content)
    ? content.flatMap((part) => part?.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n")
    : "");
  if (!text.trim() || text.trimStart().startsWith("!")) return;
  return { text, cwd, time: Number.isFinite(timestamp) ? timestamp : Date.parse(entry.timestamp) || 0 };
}

async function readPrompts(path: string, cwd: string, signal: AbortSignal): Promise<Prompt[]> {
  const text = await readFile(path, { encoding: "utf8", signal }).catch(() => "");
  const prompts: Prompt[] = [];
  for (const line of text.split("\n")) {
    if (!/"role"\s*:\s*"user"/.test(line)) continue;
    try {
      const prompt = userPrompt(JSON.parse(line) as FileEntry, cwd);
      if (prompt) prompts.push(prompt);
    } catch {
      // The last entry may be incomplete while another Pi session writes to it.
    }
  }
  return prompts;
}

function recent(prompts: readonly Prompt[]): Prompt[] {
  const seen = new Set<string>();
  return [...prompts].sort((a, b) => b.time - a.time).filter(({ text }) => {
    if (seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

function inDirectory(cwd: string, root: string): boolean {
  const path = relative(root, cwd);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function age(time: number): string {
  if (!time) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

async function pickPrompt(pi: ExtensionAPI, ctx: ExtensionContext): Promise<string | undefined> {
  const session = ctx.sessionManager;
  const currentFile = session.getSessionFile();
  const current = recent(session.getEntries().flatMap((entry) => userPrompt(entry, ctx.cwd) ?? []));
  return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
    const search = new Input({ placeholder: "Search prompts…", placeholderStyle: (text) => theme.fg("dim", text) });
    const abort = new AbortController();
    const { signal } = abort;
    const directory = session.getSessionDir();
    const standard = !directory || inDirectory(directory, join(getAgentDir(), "sessions"));
    const projects = Promise.all([
      SessionManager.listAll(undefined, signal),
      standard ? [] : SessionManager.listAll(directory, undefined, signal),
    ]).then((groups) => [...new Map(groups.flat().map((item) => [item.path, item])).values()]);
    const root = pi.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd, signal, timeout: 1000 })
      .then((result) => result.code === 0 && result.stdout.trim() ? resolve(result.stdout.trim()) : undefined)
      .catch(() => undefined);
    const directories = new Map<string, Promise<string>>();
    const canonical = (cwd: string) => {
      const cached = directories.get(cwd);
      if (cached) return cached;
      const path = realpath(cwd).catch(() => resolve(cwd));
      directories.set(cwd, path);
      return path;
    };
    const reads = new Map<string, Promise<Prompt[]>>();
    const lists: Partial<Record<Scope, Prompt[]>> = { session: current };
    const pending = new Set<Scope>();
    const failed = new Set<Scope>();
    let scope: Scope = "repo";
    let repoLabel = "repo";
    let results = current;
    let index = 0;
    let previewOffset = 0;
    let previewLines: string[] = [];
    let previewPrompt: Prompt | undefined;
    let previewWidth = 0;
    let visiblePreviewLines = 0;

    const refresh = () => {
      results = fuzzyFilter(lists[scope] ?? current, search.getValue(), (prompt) => prompt.text);
      index = 0;
      previewOffset = 0;
      tui.requestRender();
    };
    const load = async (target: Scope) => {
      if (target === "session" || lists[target] || pending.has(target)) return;
      pending.add(target);
      failed.delete(target);
      try {
        const [all, top] = await Promise.all([projects, root]);
        signal.throwIfAborted();
        if (!top) repoLabel = "folder";
        const candidates = all.filter(({ path, cwd }) => path !== currentFile && cwd);
        const here = await canonical(ctx.cwd);
        const files = target === "all" ? candidates : (await Promise.all(candidates.map(async (item) => {
          const cwd = await canonical(item.cwd);
          return cwd === here || (top !== undefined && inDirectory(cwd, top)) ? item : undefined;
        }))).filter((item) => item !== undefined);
        const loaded = [...current];
        for (let i = 0; i < files.length; i += 4) {
          signal.throwIfAborted();
          const batch = await Promise.all(files.slice(i, i + 4).map(({ path, cwd }) => {
            const read = reads.get(path) ?? readPrompts(path, cwd, signal);
            reads.set(path, read);
            return read;
          }));
          for (const prompts of batch) loaded.push(...prompts);
        }
        lists[target] = recent(loaded);
      } catch {
        failed.add(target);
      } finally {
        pending.delete(target);
        if (!signal.aborted && scope === target) refresh();
      }
    };

    void load(scope);
    return {
      get focused() { return search.focused; },
      set focused(value: boolean) { search.focused = value; },
      invalidate() { search.invalidate(); },
      dispose() { abort.abort(); },
      handleInput(data: string) {
        if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return done(undefined);
        if (keys.matches(data, "tui.select.confirm")) {
          const prompt = results[index];
          if (prompt) done(prompt.text);
          return;
        }
        if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
          scope = scopes[(scopes.indexOf(scope) + (matchesKey(data, "tab") ? 1 : 2)) % scopes.length];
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
        const rows = Math.max(1, Math.min(5, Math.floor(tui.terminal.rows / 5)));
        const start = Math.max(0, Math.min(index - rows + 1, results.length - rows));
        const matches = results.slice(start, start + rows).map((prompt, i) => {
          const active = i + start === index;
          const summary = prompt.text.trimStart().split("\n", 1)[0]?.trimEnd() ?? "";
          const workspace = scope === "all" ? singleLine(clean(basename(prompt.cwd) || prompt.cwd)) : "";
          const meta = truncateToWidth([workspace, age(prompt.time)].filter(Boolean).join(" · "), Math.floor(inner / 3));
          const label = truncateToWidth(summary.replaceAll("\t", " "), Math.max(0, inner - 2 - (meta ? visibleWidth(meta) + 2 : 0)));
          return (active ? theme.fg("accent", "› " + label) : "  " + label) + (meta ? theme.fg("dim", `  ${meta}`) : "");
        });
        if (!matches.length) matches.push(theme.fg("dim", pending.has(scope) ? "Looking for prompts…" : failed.has(scope) ? "Could not read prompt history" : "No matching prompts"));
        const prompt = results[index];
        if (prompt !== previewPrompt || inner !== previewWidth) {
          previewPrompt = prompt;
          previewWidth = inner;
          previewLines = prompt ? wrapTextWithAnsi(prompt.text.replaceAll("\t", "  "), inner) : [];
        }
        visiblePreviewLines = tui.terminal.rows >= 16 ? Math.min(5, Math.floor(tui.terminal.rows / 5)) : 0;
        const maxOffset = Math.max(0, previewLines.length - visiblePreviewLines);
        previewOffset = Math.min(maxOffset, previewOffset);
        const preview = visiblePreviewLines && previewLines.length
          ? ["", ...previewLines.slice(previewOffset, previewOffset + visiblePreviewLines).map((line) => theme.fg("muted", line))]
          : [];
        const help = `↑↓ move  Tab scope  ↵  load  Esc close${visiblePreviewLines && maxOffset ? "  Shift+↑↓ preview" : ""}`;
        return [heading, ...search.render(inner), ...matches, ...preview, theme.fg("dim", help)].map(panel);
      },
    };
  });
}

export default function promptRecall(pi: ExtensionAPI) {
  let pickerOpen = false;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const previous = ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      const editor = previous?.(tui, theme, keys) ?? new CustomEditor(tui, theme, keys);
      const handleInput = editor.handleInput.bind(editor);
      editor.handleInput = (data) => {
        if (!matchesKey(data, "up") || editor.getText() !== "" || ("focused" in editor && editor.focused === false) ||
            ("isShowingAutocomplete" in editor && typeof editor.isShowingAutocomplete === "function" && editor.isShowingAutocomplete())) {
          return handleInput(data);
        }
        if (pickerOpen) return;
        pickerOpen = true;
        void pickPrompt(pi, ctx).then((text) => {
          if (text !== undefined && ctx.ui.getEditorText() === "") ctx.ui.setEditorText(text);
        }).catch(() => ctx.ui.notify("Could not open prompt history", "error"))
          .finally(() => { pickerOpen = false; });
      };
      return editor;
    });
  });
}
