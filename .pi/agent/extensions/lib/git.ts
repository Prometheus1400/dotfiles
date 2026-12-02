import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export type Stack = { readonly at: number; readonly of: number; readonly restack: boolean };
export type GitStatus = {
  /** Branch name; absent when detached or unborn. */
  readonly branch?: string;
  readonly detached: boolean;
  readonly changed: number;
  readonly untracked: number;
  readonly conflicts: number;
  readonly ahead?: number;
  readonly behind?: number;
  readonly added?: number;
  readonly removed?: number;
  readonly stack?: Stack;
};
export type GraphiteState = Record<string, { trunk?: boolean; needs_restack?: boolean; parents?: { ref: string }[] }>;

/** `git status --porcelain=v2 --branch`: `#` headers, then one line per changed (`1`/`2`), unmerged (`u`), or untracked (`?`) path. */
export function parseStatus(out: string): GitStatus {
  const lines = out.split("\n").filter(Boolean);
  const header = (name: string) => lines.find(l => l.startsWith(`# branch.${name} `))?.slice(`# branch.${name} `.length);
  const ab = /^\+(\d+) -(\d+)$/.exec(header("ab") ?? "");
  const head = header("head")?.trim();
  const count = (...kinds: string[]) => lines.filter(l => kinds.includes(l.split(" ", 1)[0] ?? "")).length;
  return {
    ...(head && head !== "(detached)" ? { branch: head } : {}),
    detached: head === "(detached)",
    changed: count("1", "2"),
    untracked: count("?"),
    conflicts: count("u"),
    ...(ab ? { ahead: Number(ab[1]), behind: Number(ab[2]) } : {}),
  };
}

/** `git diff HEAD --shortstat`: " 3 files changed, 120 insertions(+), 30 deletions(-)"; either count may be absent. */
export const parseShortstat = (out: string): { added: number; removed: number } => ({
  added: Number(/(\d+) insertion/.exec(out)?.[1] ?? 0),
  removed: Number(/(\d+) deletion/.exec(out)?.[1] ?? 0),
});

/** Position of `branch` in its Graphite stack: ancestors down to trunk, plus descendants while the chain is unbranched. */
export function stackPosition(state: GraphiteState, branch: string): Stack | undefined {
  const own = state[branch];
  if (!own || own.trunk) return undefined;
  const chain: string[] = [];
  for (let b: string | undefined = branch; b && !chain.includes(b);) {
    const node: GraphiteState[string] | undefined = state[b];
    if (!node || node.trunk) break;
    chain.push(b);
    b = node.parents?.[0]?.ref;
  }
  const children = (b: string) => Object.keys(state).filter(c => state[c]?.parents?.[0]?.ref === b);
  for (let next = children(branch); next.length === 1; next = children(next[0] ?? "")) {
    const only = next[0];
    if (only === undefined || chain.includes(only)) break;
    chain.unshift(only);
  }
  return { at: chain.length - chain.indexOf(branch), of: chain.length, restack: chain.some(b => state[b]?.needs_restack) };
}

const run = promisify(execFile);

export type ReadOptions = {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Add `added`/`removed` line counts against `HEAD` when the tree is dirty. */
  readonly lines?: boolean;
  /** Add the Graphite stack position, only in repos Graphite already tracks. */
  readonly graphite?: boolean;
};

/** Status of the repository containing `cwd`, or `undefined` outside a repository or when git fails. */
export async function readRepoStatus(cwd: string, { timeoutMs = 10_000, signal, lines = false, graphite = false }: ReadOptions = {}) {
  const opts = {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 << 20,
    ...(signal ? { signal } : {}),
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  } as const;
  try {
    const { stdout } = await run("git", ["status", "--porcelain=v2", "--branch"], opts);
    let git = parseStatus(stdout);
    if (lines && (git.changed || git.conflicts)) {
      const diff = await run("git", ["diff", "HEAD", "--shortstat"], opts).catch(() => undefined);
      if (diff) git = { ...git, ...parseShortstat(diff.stdout) };
    }
    if (!graphite || !git.branch) return git;
    // In a repo Graphite doesn't know, `gt` starts its interactive setup.
    const common = (await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], opts)).stdout.trim();
    if (!existsSync(join(common, ".graphite_repo_config"))) return git;
    try {
      const { stdout: state } = await run("gt", ["state"], opts);
      const stack = stackPosition(JSON.parse(state) as GraphiteState, git.branch);
      return stack ? { ...git, stack } : git;
    } catch {
      return git;
    }
  } catch {
    return undefined;
  }
}
