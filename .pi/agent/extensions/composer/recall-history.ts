// Prompt history for recall: the user prompts of this session and of other sessions in the same repo or anywhere.
import { readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { SessionManager, getAgentDir, type ExtensionAPI, type ExtensionContext, type FileEntry } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

export type Prompt = { readonly text: string; readonly cwd: string; readonly time: number };

const clean = (text: string) =>
  stripTerminalSequences(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");

export function userPrompt(entry: FileEntry, cwd: string): Prompt | undefined {
  if (entry?.type !== "message" || entry.message?.role !== "user") return;
  const { content, timestamp } = entry.message;
  const text = clean(
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.flatMap(part => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n")
        : "",
  );
  if (!text.trim() || text.trimStart().startsWith("!")) return;
  return { text, cwd, time: Number.isFinite(timestamp) ? timestamp : Date.parse(entry.timestamp) || 0 };
}

export async function readPrompts(path: string, cwd: string, signal: AbortSignal, ctx: Pick<ExtensionContext, "ui">): Promise<Prompt[]> {
  const text = await readFile(path, { encoding: "utf8", signal }).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    const reason = error instanceof Error ? error.message : String(error);
    ctx.ui.notify(`Could not read prompt history from ${basename(path)}: ${reason}`, "warning");
    return "";
  });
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

export function recent(prompts: readonly Prompt[]): Prompt[] {
  const seen = new Set<string>();
  return [...prompts]
    .sort((a, b) => b.time - a.time)
    .filter(({ text }) => {
      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    });
}

function inDirectory(cwd: string, root: string): boolean {
  const path = relative(root, cwd);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Prompts for a wider scope, and whether the working directory is inside a git repo. */
export type ScopeHistory = { readonly prompts: Prompt[]; readonly inRepo: boolean };

/** Loads `repo` and `all` history on demand, sharing session listings and file reads between them. */
export function createHistory(
  pi: Pick<ExtensionAPI, "exec">,
  ctx: ExtensionContext,
  current: readonly Prompt[],
  readConcurrency: number,
  signal: AbortSignal,
): { load(target: "repo" | "all"): Promise<ScopeHistory> } {
  const session = ctx.sessionManager;
  const currentFile = session.getSessionFile();
  const directory = session.getSessionDir();
  const standard = !directory || inDirectory(directory, join(getAgentDir(), "sessions"));
  const readScope = () =>
    Promise.all([
      Promise.all([SessionManager.listAll(undefined, signal), standard ? [] : SessionManager.listAll(directory, undefined, signal)]).then(
        groups => [...new Map(groups.flat().map(item => [item.path, item])).values()],
      ),
      pi
        .exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd, signal, timeout: 1000 })
        .then(result => (result.code === 0 && result.stdout.trim() ? resolve(result.stdout.trim()) : undefined))
        .catch(() => undefined),
    ]);
  let scope: ReturnType<typeof readScope> | undefined;
  const directories = new Map<string, Promise<string>>();
  const canonical = (cwd: string) => {
    const cached = directories.get(cwd);
    if (cached) return cached;
    const path = realpath(cwd).catch(() => resolve(cwd));
    directories.set(cwd, path);
    return path;
  };
  const reads = new Map<string, Promise<Prompt[]>>();

  return {
    async load(target) {
      const [all, top] = await (scope ??= readScope());
      signal.throwIfAborted();
      const candidates = all.filter(({ path, cwd }) => path !== currentFile && cwd);
      const here = await canonical(ctx.cwd);
      const files =
        target === "all"
          ? candidates
          : (
              await Promise.all(
                candidates.map(async item => {
                  const cwd = await canonical(item.cwd);
                  return cwd === here || (top !== undefined && inDirectory(cwd, top)) ? item : undefined;
                }),
              )
            ).filter(item => item !== undefined);
      const loaded = [...current];
      for (let i = 0; i < files.length; i += readConcurrency) {
        signal.throwIfAborted();
        const batch = await Promise.all(
          files.slice(i, i + readConcurrency).map(({ path, cwd }) => {
            const read = reads.get(path) ?? readPrompts(path, cwd, signal, ctx);
            reads.set(path, read);
            return read;
          }),
        );
        for (const prompts of batch) loaded.push(...prompts);
      }
      return { prompts: recent(loaded), inRepo: top !== undefined };
    },
  };
}
