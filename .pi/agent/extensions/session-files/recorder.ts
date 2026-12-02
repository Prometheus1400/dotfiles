// Snapshots a file before Pi writes it and records the change. Paths that can't be tracked
// still get the write, but the journal is cleared.
import { writeFile } from "node:fs/promises";
import { canonicalPath, hash, takeSnapshot } from "./rewind-files.ts";
import { matches, type Journal, type Snapshot } from "./journal.ts";
import { inline } from "../lib/text.ts";

export const trackedWrite =
  (journal: Journal, enabled: () => boolean) =>
  async (path: string, content: string): Promise<void> => {
    if (!enabled() || !journal.active) return writeFile(path, content, "utf8");
    const generation = journal.generation;
    let target = path;
    let before: Snapshot | null | undefined;
    try {
      target = await canonicalPath(path);
      before = await takeSnapshot(target);
    } catch {
      // Untrackable paths retain the normal tool behavior, but break the rewind history.
    }
    let succeeded = false;
    try {
      await writeFile(path, content, "utf8");
      succeeded = true;
    } finally {
      if (generation === journal.generation) {
        try {
          if (before === undefined || (await canonicalPath(path)) !== target) {
            throw new Error("Original file could not be tracked");
          }
          const after = await takeSnapshot(target);
          if (!matches(before, after)) {
            if (!succeeded || !after || after.hash !== hash(content) || (before && before.mode !== after.mode)) {
              throw new Error("Unexpected file state after the write");
            }
            const { hash: digest, mode } = after;
            journal.record({ path: target, before, after: { hash: digest, mode } });
          }
        } catch {
          if (generation === journal.generation) journal.reset(`Rewind history was cleared: could not track ${inline(path)}`);
        }
      }
    }
  };
