// Replay of successful edit/write calls: one entry per file still on disk, in first-touch order.
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { successfulMutations } from "../lib/session.ts";

export type Change = {
  readonly path: string;
  /** First changed line of the most recent change; earlier changes' lines may have moved. */
  readonly line: number;
  readonly writes: number;
  readonly edits: number;
};

/** Edit diffs look like "+31 text" / "-32 text" / " 28 text". */
export const firstChangedLine = (diff: unknown): number => {
  if (typeof diff !== "string") return 1;
  const match = /^[+-]\s*(\d+)/m.exec(diff);
  return match?.[1] ? Number(match[1]) : 1;
};

/** Resolve symlinks so one file reached through two paths gets one entry. */
const canonical = (path: string): string => (existsSync(path) ? realpathSync(path) : path);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export const describeChange = (change: Change): string =>
  [
    change.writes > 0 ? (change.writes === 1 ? "write" : plural(change.writes, "write")) : "",
    change.edits > 0 ? plural(change.edits, "edit") : "",
  ]
    .filter(Boolean)
    .join(", ");

/** Files the branch wrote or edited, keyed by canonical path, keeping the latest change's line. */
export const collectChanges = (branch: readonly SessionEntry[], cwd: string): Change[] => {
  const byPath = new Map<string, Change>();
  for (const { tool, path: raw, result } of successfulMutations(branch)) {
    const path = canonical(resolve(cwd, raw));
    const prev = byPath.get(path);
    byPath.set(path, {
      path,
      line: tool === "edit" ? firstChangedLine((result.details as { diff?: unknown } | undefined)?.diff) : 1,
      writes: (prev?.writes ?? 0) + (tool === "write" ? 1 : 0),
      edits: (prev?.edits ?? 0) + (tool === "edit" ? 1 : 0),
    });
  }
  return [...byPath.values()].filter(change => existsSync(change.path));
};
