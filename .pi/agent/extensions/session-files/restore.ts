// Confirmation and file restore for one rewind choice. Chat navigation stays with the command.
import { withFileMutationQueue, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, sep } from "node:path";
import { restoreFile } from "./rewind-files.ts";
import { inline } from "../lib/text.ts";
import type { Journal, RewindChoice } from "./journal.ts";

const clean = inline;
const fileCount = (n: number): string => `${n} ${n === 1 ? "file" : "files"}`;

export const pathLabel = (cwd: string, path: string): string => {
  const rel = relative(cwd, path);
  return clean(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? path : rel);
};

/** Pages through the files a choice would undo and asks what to rewind. */
export const confirmRewind = async (
  { bookmark, files }: RewindChoice,
  canRewindChat: boolean,
  cwd: string,
  pageSize: number,
  ctx: ExtensionContext,
): Promise<"both" | "files" | "back" | undefined> => {
  const pages = Math.ceil(files.length / pageSize);
  const both = files.length ? "Rewind files + chat" : "Rewind chat";
  const filesOnly = "Rewind files only";
  let page = 0;
  while (true) {
    const rows = files
      .slice(page * pageSize, (page + 1) * pageSize)
      .map(({ before, path }) => `${before ? "Restore" : "Remove"} · ${pathLabel(cwd, path)}`);
    const action = await ctx.ui.select(
      [
        `Rewind to before #${bookmark.id} · ${bookmark.label}?`,
        ...(canRewindChat ? ["Chat rewind returns this prompt to the editor. The old branch stays in /tree."] : []),
        files.length
          ? `${fileCount(files.length)} to undo${pages > 1 ? ` · page ${page + 1}/${pages}` : ""}`
          : "No tracked file changes to undo.",
        ...rows,
      ].join("\n"),
      [
        ...(canRewindChat ? [both] : ["Cancel"]),
        ...(files.length ? [filesOnly] : []),
        ...(page < pages - 1 ? ["Next files"] : []),
        ...(page > 0 ? ["Previous files"] : []),
        "Back to prompts",
        ...(canRewindChat ? ["Cancel"] : []),
      ],
    );
    if (action === "Next files") page++;
    else if (action === "Previous files") page--;
    else if (action === both) return "both";
    else if (action === filesOnly) return "files";
    else return action === "Back to prompts" ? "back" : undefined;
  }
};

export type RestoreResult =
  { readonly ok: true; readonly restored: number } | { readonly ok: false; readonly restored: number; readonly path: string };

/** Restore every file of a choice, stopping at the first one that fails. */
export const restoreChoice = async (
  choice: RewindChoice,
  journal: Journal,
  revision: number,
  stillCurrent: () => boolean,
): Promise<RestoreResult> => {
  let restored = 0;
  for (const file of choice.files) {
    try {
      await withFileMutationQueue(file.path, () => restoreFile(file, stillCurrent));
      restored++;
    } catch {
      if (revision === journal.revision) journal.reset("Rewind history was cleared after an interrupted restore");
      return { ok: false, restored, path: file.path };
    }
  }
  return { ok: true, restored };
};

export const fileCountLabel = fileCount;
