import { codeChanges, finishCode, type CodeSnapshot } from "./git-source.ts";
import { renderBlocks, readDocument, documents, imagePath, type Block, type ImageSources } from "./markdown.ts";
import { isCodeTarget, type Target } from "./model.ts";
import { digest, discover, type Workspace } from "./workspace.ts";

export { documents, imagePath, renderBlocks };
export { discover };
export type { Block, ImageSources, Workspace };
export type { Target } from "./model.ts";

export type MarkdownSnapshot = {
  mode: "markdown";
  path: string;
  source: string;
  blocks: Block[];
  title: string;
  description: string;
  revision: string;
};
export type Snapshot = { id: string } & (({ mode: "code" } & CodeSnapshot) | MarkdownSnapshot);

// `reuse` returns an already-built snapshot with the same ID, skipping highlighting and rendering.
export async function snapshot(
  workspace: Workspace,
  target: Target,
  signal: AbortSignal,
  reuse: (id: string) => Snapshot | undefined = () => undefined,
): Promise<Snapshot> {
  if (isCodeTarget(target)) {
    if (!workspace.git) throw new Error("Select a Git worktree for code review.");
    const data = await codeChanges(workspace, target, signal);
    const id = digest([workspace.id, target, data]);
    const built = reuse(id);
    if (built) return built;
    return { id, mode: "code", ...(await finishCode(data, signal)) };
  }
  const document = await readDocument(workspace, target.path, signal);
  const id = digest([workspace.id, target, document.source, [...document.images.values()].map(digest)]);
  const built = reuse(id);
  if (built) return built;
  return {
    id,
    mode: "markdown",
    path: target.path,
    source: document.source,
    blocks: renderBlocks(document.source, document.images, document.tokens, target.path),
    title: "Review rendered Markdown",
    description: "Select a passage or comment on a whole block.",
    revision: "working tree",
  };
}
