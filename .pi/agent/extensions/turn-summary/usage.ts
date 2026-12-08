// Token and time accounting for one run, and the summary row it becomes.
import { compactCount, elapsed } from "../lib/format.ts";

export type Turn = { readonly startedAt: number; readonly input: number; readonly output: number; readonly cacheRead: number };
export type Usage = { readonly input: number; readonly output: number; readonly cacheRead: number; readonly cacheWrite: number };

export const startTurn = (now: number): Turn => ({ startedAt: now, input: 0, output: 0, cacheRead: 0 });

/** Pi reports cached reads and writes separately from uncached input; input counts all three. */
export const addUsage = (turn: Turn, { input, output, cacheRead, cacheWrite }: Usage): Turn => ({
  ...turn,
  input: turn.input + input + cacheRead + cacheWrite,
  output: turn.output + output,
  cacheRead: turn.cacheRead + cacheRead,
});

/** Summary rows, longest first; empty when the run used no tokens. */
export const summaryVariants = (turn: Turn, now: number): string[] => {
  if (turn.input + turn.output === 0) return [];
  const cache = turn.input > 0 ? ` · cache ${Math.round((100 * turn.cacheRead) / turn.input)}%` : "";
  const counts = `${compactCount(turn.input)} in · ${compactCount(turn.output)} out`;
  const summary = counts + cache;
  // The same notation the live working row used for this run, so the time keeps its format at settle.
  return [`${summary} · ${elapsed(now - turn.startedAt)}`, summary, counts];
};
