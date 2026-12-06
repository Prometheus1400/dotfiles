// Git state that follows the branch on the session row, worded and dim; only states that need action take a colour.
//   2 of 3 in stack · 2 ahead, 1 behind · 3 changed, 1 untracked
import { readRepoStatus, type GitStatus } from "../lib/git.ts";
import { startTicker } from "../lib/tui.ts";

export type GitColor = "dim" | "warning" | "error";
export type GitPart = { readonly text: string; readonly color: GitColor };
/** Groups are joined by " · ", parts within a group by ", ". */
export type GitPhrase = readonly (readonly GitPart[])[];
/** `wide` adds the stack position and shows only when the whole cwd still fits; `fit` is longest first. */
export type GitPhrases<P = GitPhrase> = { readonly wide?: P; readonly fit: readonly P[] };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const dim = (text: string): GitPart => ({ text, color: "dim" });
const keep = (...groups: GitPart[][]): GitPhrase => groups.filter(g => g.length);

/** A clean branch level with its upstream has nothing to report. */
export function gitPhrases(git: GitStatus): GitPhrases {
  const restack: GitPart[] = git.stack?.restack ? [{ text: "needs restack", color: "warning" }] : [];
  const remote = [...(git.ahead ? [dim(`${git.ahead} ahead`)] : []), ...(git.behind ? [dim(`${git.behind} behind`)] : [])];
  const tree: GitPart[] = [
    ...(git.conflicts ? [{ text: plural(git.conflicts, "conflict"), color: "error" as const }] : []),
    ...(git.changed ? [dim(`${git.changed} changed`)] : []),
    ...(git.untracked ? [dim(`${git.untracked} untracked`)] : []),
  ];
  const fit = [keep(restack, remote, tree), keep(restack, tree.length ? tree : remote)].filter(
    (p, i, all) => p.length && (i === 0 || phraseText(p) !== phraseText(all[i - 1]!)),
  );
  const wide =
    git.stack && git.stack.of > 1 ? keep([dim(`${git.stack.at} of ${git.stack.of} in stack`), ...restack], remote, tree) : undefined;
  return wide ? { wide, fit } : { fit };
}

export const phraseText = (phrase: GitPhrase): string => phrase.map(g => g.map(p => p.text).join(", ")).join(" · ");

/**
 * Rereads the repository now, every `refreshMs`, and on each call of the returned `refresh`; overlapping requests
 * collapse into one more read. `onChange` fires after every read.
 */
export function watchGit(cwd: string, refreshMs: number, onChange: (git: GitStatus | undefined) => void) {
  let reading = false,
    again = false,
    stopped = false;
  const refresh = async () => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        const git = await readRepoStatus(cwd, { graphite: true });
        if (!stopped) onChange(git);
      } while (again && !stopped);
    } finally {
      reading = false;
    }
  };
  const stop = startTicker(refreshMs, () => void refresh());
  void refresh();
  return {
    refresh: () => void refresh(),
    stop: () => {
      stopped = true;
      stop();
    },
  };
}
