import { readdir, realpath } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "../lib/exec.ts";
import { parseGitDiff } from "../lib/git-diff.ts";

export type Change = {
  readonly path: string;
  readonly line: number;
  readonly label: string;
};

type Checkout = { readonly name: string; readonly cwd: string };

const git = (cwd: string, args: readonly string[]) => run("git", ["--no-pager", ...args], { cwd, timeoutMs: 10_000 });

/** Keep local names for symlinked checkouts, and don't treat ordinary folders within a repo as separate choices. */
export async function discoverCheckouts(cwd: string): Promise<readonly Checkout[]> {
  const root = await realpath(cwd);
  const entries = (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const children = await Promise.all(
    entries.map(async entry => {
      if (entry.name === ".git" || !(entry.isDirectory() || entry.isSymbolicLink())) return;
      const dir = join(cwd, entry.name);
      if (!existsSync(join(dir, ".git"))) return;
      const actual = await realpath(dir).catch(() => undefined);
      if (!actual || actual === root) return;
      const top = await git(dir, ["rev-parse", "--show-toplevel"]).catch(() => undefined);
      if (top?.replace(/\n$/, "") === actual) return { name: entry.name, cwd: dir };
    }),
  );
  return [{ name: ".", cwd }, ...children.filter(child => child !== undefined)];
}

/** Review the working tree against the index, relative to the selected directory. */
export async function collectChanges(cwd: string): Promise<{ files: Change[]; deleted: string[] }> {
  if ((await git(cwd, ["rev-parse", "--is-inside-work-tree"])).trim() !== "true") {
    throw new Error("Not inside a Git worktree.");
  }
  const [diff, untracked] = await Promise.all([
    git(cwd, [
      "diff",
      "--relative",
      "--raw",
      "-z",
      "--patch",
      "--unified=0",
      "--no-renames",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--ignore-submodules=all",
      "--output-indicator-new=+",
      "--output-indicator-old=-",
      "--output-indicator-context= ",
      "--",
      ".",
    ]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."]),
  ]);
  const files = new Map<string, Change>();
  const deleted: string[] = [];
  for (const { path, status, hunks } of parseGitDiff(diff)) {
    if (status === "D") {
      deleted.push(path);
      continue;
    }
    const absolute = resolve(cwd, path);
    const line = Math.max(1, Number(/ \+(\d+)/.exec(hunks[0]?.header ?? "")?.[1] ?? 1));
    if (existsSync(absolute) && !files.has(absolute)) {
      files.set(absolute, { path: absolute, label: status === "U" ? "unmerged" : "unstaged", line });
    }
  }
  for (const path of untracked.split("\0")) {
    if (!path || path.endsWith("/")) continue;
    const absolute = resolve(cwd, path);
    if (!files.has(absolute)) files.set(absolute, { path: absolute, line: 1, label: "untracked" });
  }
  return { files: [...files.values()], deleted };
}
