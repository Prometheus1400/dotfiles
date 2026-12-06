import { extname } from "node:path";
import hljs from "highlight.js/lib/common";
import { run as runQuiet } from "../lib/exec.ts";
import { parseGitDiff, parseHunks, type Change } from "../lib/git-diff.ts";
import { readWorkingFile } from "./files.ts";
import type { CodeTarget } from "./model.ts";
import type { Workspace } from "./workspace.ts";

const maxBuffer = 8 * 1024 * 1024;
const fileCountLimit = 600;

export async function run(cmd: "git" | "gh", args: string[], cwd: string, signal?: AbortSignal, input?: "") {
  try {
    return await runQuiet(cmd, args, { cwd, maxBuffer, timeoutMs: cmd === "gh" ? 45_000 : 10_000, signal, input });
  } catch (error) {
    const e = error as { code?: string; killed?: boolean; stderr?: string };
    if (e.code === "ENOENT") throw new Error(`${cmd} is not installed.`);
    if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw new Error(`${cmd} output is too large for review. Try a smaller change.`);
    if (e.killed || signal?.aborted) throw new Error(`${cmd} did not finish in time or was cancelled.`);
    throw new Error(e.stderr?.trim().slice(0, 1500) || `${cmd} could not load this review target.`);
  }
}
export const git = (root: string, args: string[], signal?: AbortSignal, input?: "") =>
  run("git", ["--no-pager", ...args], root, signal, input);
export const gh = (root: string, args: string[], signal?: AbortSignal) => run("gh", args, root, signal);
export const gitPath = (text: string) => text.replace(/\n$/, "");
export const nulList = (input: string) => input.split("\0").filter(Boolean);

// Highlight.js escapes source text and emits only syntax spans. Balance open spans at each
// newline so multiline tokens keep their color when rendered in separate diff rows.
function highlightedLines(source: string, language: string): string[] {
  const open: string[] = [];
  return hljs
    .highlight(source, { language, ignoreIllegals: true })
    .value.replace(/<span class="[\w -]+">|<\/span>|\n/g, token => {
      if (token === "\n") return "</span>".repeat(open.length) + "\n" + open.join("");
      if (token === "</span>") open.pop();
      else open.push(token);
      return token;
    })
    .split("\n");
}

// Highlighting is the costliest step of a snapshot; yield between chunks so the server keeps answering other requests.
const yieldEvery = 32 * 1024;
async function highlightDiffs(files: Change[], signal: AbortSignal) {
  let budget = 512 * 1024,
    sinceYield = 0;
  for (const file of files)
    for (const side of ["new", "old"] as const) {
      const path = side === "old" ? (file.oldPath ?? file.path) : file.path;
      const language = extname(path).slice(1).toLowerCase();
      if (!hljs.getLanguage(language)) continue;
      for (const hunk of file.hunks) {
        const rows = hunk.rows.filter(row => row[side] !== null);
        if (!rows.length || rows.every(row => row.html !== undefined)) continue;
        const source = rows.map(row => row.text).join("\n");
        if (source.length > Math.min(budget, 64 * 1024)) continue;
        budget -= source.length;
        sinceYield += source.length;
        if (sinceYield > yieldEvery) {
          sinceYield = 0;
          await new Promise(resolve => setImmediate(resolve));
          signal.throwIfAborted();
        }
        const lines = highlightedLines(source, language);
        if (lines.length !== rows.length) continue;
        rows.forEach((row, i) => {
          row.html ??= lines[i];
        });
      }
    }
}

export type CodeSnapshot = { title: string; description: string; revision: string; files: Change[]; warning?: string };

export async function codeChanges(workspace: Workspace, target: CodeTarget, signal: AbortSignal): Promise<CodeSnapshot> {
  const { root, branch } = workspace;
  const diffFlags = [
    "diff",
    "--raw",
    "-z",
    "-p",
    "--unified=3",
    "--no-renames",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--relative",
    "--submodule=short",
    "--output-indicator-new=+",
    "--output-indicator-old=-",
    "--output-indicator-context= ",
  ];
  if (target.source === "unstaged") {
    const [patch, others] = await Promise.all([
      git(root, [...diffFlags, "--"], signal),
      git(root, ["ls-files", "--others", "--exclude-standard", "-z"], signal),
    ]);
    const files = parseGitDiff(patch);
    if (files.length > fileCountLimit) throw new Error("Too many changed files to review at once.");
    const untracked = nulList(others);
    let remaining = 2 * 1024 * 1024;
    const untrackedSlots = fileCountLimit - files.length;
    for (const path of untracked.slice(0, untrackedSlots)) {
      if (signal.aborted) break;
      try {
        const text = await readWorkingFile(root, path, Math.min(96 * 1024, remaining));
        remaining -= Buffer.byteLength(text);
        const lines = text ? text.replace(/\n$/, "").split("\n") : [];
        const hunks = lines.length
          ? [
              {
                header: `@@ -0,0 +1,${lines.length} @@`,
                rows: lines.map((text, i) => ({ kind: "add" as const, old: null, new: i + 1, text })),
              },
            ]
          : [];
        files.push({ path, status: "?", hunks, notice: hunks.length ? undefined : "Empty untracked file." });
      } catch (err) {
        files.push({ path, status: "?", hunks: [], notice: (err as Error).message });
      }
    }
    return {
      title: "Review unstaged changes",
      description: "Working tree against the index, including untracked files. Staged changes aren’t included.",
      revision: "index → working tree",
      files,
      warning: untracked.length > untrackedSlots ? "The file list was capped." : undefined,
    };
  }
  if (target.source === "commit") {
    const ref = target.ref || "HEAD";
    const oid = (await git(root, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], signal)).trim();
    const parents = (await git(root, ["rev-list", "--parents", "-n", "1", oid], signal)).trim().split(" ");
    const base = parents[1] ?? (await git(root, ["hash-object", "-t", "tree", "--stdin"], signal, "")).trim();
    const files = parseGitDiff(await git(root, [...diffFlags, base, oid, "--"], signal));
    if (files.length > fileCountLimit) throw new Error("Too many changed files to review at once.");
    return {
      title: `Review commit ${oid.slice(0, 8)}`,
      description: `${branch} · Compared with the ${parents[1] ? "first parent" : "empty tree"}.`,
      revision: `${base} → ${oid}`,
      files,
    };
  }

  // Resolve the repository in this worktree using the same selection rules as gh pr view.
  const repo = JSON.parse(await gh(root, ["repo", "view", "--json", "nameWithOwner,url"], signal)) as {
    nameWithOwner: string;
    url: string;
  };
  const host = new URL(repo.url).hostname;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo.nameWithOwner)) throw new Error("Could not determine the GitHub repository.");
  const number = target.ref;
  if (!/^[1-9]\d{0,9}$/.test(number)) throw new Error("Enter a pull request number.");
  const endpoint = `repos/${repo.nameWithOwner}/pulls/${number}`;
  const get = (...args: string[]) => gh(root, ["api", "--hostname", host, ...args], signal);
  type Pull = { title: string; head: { sha: string }; base: { sha: string }; changed_files: number };
  const pr = JSON.parse(await get(endpoint)) as Pull;
  if (pr.changed_files > fileCountLimit) throw new Error("Too many changed files to review at once.");
  type PullFile = { filename: string; previous_filename?: string; status: string; patch?: string };
  const pages = JSON.parse(await get("--paginate", "--slurp", `${endpoint}/files?per_page=100`)) as PullFile[][];
  const after = JSON.parse(await get(endpoint)) as Pull;
  if (pr.base.sha !== after.base.sha || pr.head.sha !== after.head.sha)
    throw new Error("The pull request changed while loading. Refresh to retry.");
  // GitHub paths are relative to the repository; keep the ones under this workspace, relative to it.
  const prefix = gitPath(await git(root, ["rev-parse", "--show-prefix"], signal));
  const scoped = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : undefined);
  const all = pages.flat();
  const files: Change[] = all.flatMap(f => {
    const path = scoped(f.filename);
    if (path === undefined) return [];
    let hunks = [] as ReturnType<typeof parseHunks>;
    let notice: string | undefined;
    try {
      if (f.patch) hunks = parseHunks(f.patch);
    } catch {
      notice = "GitHub returned an incomplete patch for this file.";
    }
    if (!hunks.length && !notice) notice = "GitHub did not provide a text patch for this file.";
    return [
      { path, oldPath: f.previous_filename && (scoped(f.previous_filename) ?? f.previous_filename), status: f.status, hunks, notice },
    ];
  });
  return {
    title: `PR #${number} · ${pr.title}`,
    description: `Pull request changes from ${repo.nameWithOwner}${prefix ? ` under ${prefix}` : ""}.`,
    revision: `${pr.base.sha} → ${pr.head.sha}`,
    files,
    warning: all.length !== pr.changed_files ? "GitHub did not return all changed files." : undefined,
  };
}

export async function finishCode(data: CodeSnapshot, signal: AbortSignal): Promise<CodeSnapshot> {
  let remaining = 24_000;
  for (const file of data.files) {
    let rows = 0;
    file.hunks = file.hunks.filter(hunk => {
      if (hunk.rows.length > remaining || rows + hunk.rows.length > 8_000) {
        file.notice = "Some hunks exceed the review size limit and aren’t shown.";
        return false;
      }
      remaining -= hunk.rows.length;
      rows += hunk.rows.length;
      return true;
    });
  }
  await highlightDiffs(data.files, signal);
  return data;
}
