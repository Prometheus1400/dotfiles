// A right-aligned git readout that joins the summary row when it fits.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { dockTrailing } from "../composer-layout/roles.ts";
import { readRepoStatus, type GitStatus } from "../lib/git.ts";
import { startTicker } from "../lib/tui.ts";

export const gitKey = "turn-summary-git";

type Color = "dim" | "success" | "warning" | "error" | "toolDiffAdded" | "toolDiffRemoved";
type Part = { readonly text: string; readonly color: Color };
// Groups joined by " · ", parts within a group by spaces. Longest first; the caller takes the first that fits.
// Icons follow the dashboard header: ↑ ahead, ↓ behind, ✎ changed files, ? untracked.
export function gitVariants(git: GitStatus): Part[][][] {
  const stack: Part[] = [
    ...(git.stack && git.stack.of > 1 ? [{ text: `stack ${git.stack.at}/${git.stack.of}`, color: "dim" as const }] : []),
    ...(git.stack?.restack ? [{ text: "restack", color: "warning" as const }] : []),
  ];
  const remote: Part[] = [
    ...(git.ahead ? [{ text: `↑${git.ahead}`, color: "success" as const }] : []),
    ...(git.behind ? [{ text: `↓${git.behind}`, color: "warning" as const }] : []),
  ];
  const lines: Part[] = [
    ...(git.added ? [{ text: `+${git.added}`, color: "toolDiffAdded" as const }] : []),
    ...(git.removed ? [{ text: `−${git.removed}`, color: "toolDiffRemoved" as const }] : []),
  ];
  const marks: Part[] = [
    ...(git.detached ? [{ text: "detached", color: "warning" as const }] : []),
    ...(git.conflicts ? [{ text: `${git.conflicts} conflicted`, color: "error" as const }] : []),
    ...(git.changed ? [{ text: `✎${git.changed}`, color: "warning" as const }] : []),
    ...(git.untracked ? [{ text: `?${git.untracked}`, color: "dim" as const }] : []),
  ];
  const tree = marks.length ? [...marks, ...lines] : [{ text: "clean", color: "dim" as const }];
  const keep = (...groups: Part[][]) => groups.filter(g => g.length);
  return [
    keep(stack, remote, tree),
    keep(
      stack.filter(p => p.color !== "dim"),
      remote,
      tree,
    ),
    keep(remote, marks.length ? marks : tree),
    keep(marks.length ? marks : tree),
  ];
}

const plainText = (groups: Part[][]) => groups.map(g => g.map(p => p.text).join(" ")).join(" · ");

export function showGit(
  config: { readonly git: boolean; readonly gitRefreshMs: number },
  ctx: ExtensionContext,
  running: () => boolean,
): (() => void) | undefined {
  ctx.ui.setWidget(gitKey, undefined);
  if (ctx.mode !== "tui") return undefined;
  if (!config.git) return undefined;
  let git: GitStatus | undefined;
  let render: (() => void) | undefined;
  let reading = false,
    again = false;
  const refresh = async () => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        git = await readRepoStatus(ctx.cwd, { lines: true, graphite: true });
      } while (again);
    } finally {
      reading = false;
    }
    render?.();
  };
  ctx.ui.setWidget(
    gitKey,
    (tui, theme) => {
      render = () => tui.requestRender();
      // Picks up edits made outside Pi; Pi's own edits refresh when a run settles.
      const stop = startTicker(config.gitRefreshMs, () => {
        if (!running()) void refresh();
      });
      return {
        [dockTrailing]: true as const,
        render(width) {
          if (running() || !git) return [];
          const groups = gitVariants(git).find(v => visibleWidth(plainText(v)) <= width);
          if (!groups) return [];
          const line = groups.map(g => g.map(p => theme.fg(p.color, p.text)).join(" ")).join(theme.fg("dim", " · "));
          return [" ".repeat(width - visibleWidth(plainText(groups))) + line];
        },
        invalidate() {},
        dispose() {
          stop();
          render = undefined;
        },
      };
    },
    { placement: "aboveEditor" },
  );
  void refresh();
  return () => void refresh();
}
