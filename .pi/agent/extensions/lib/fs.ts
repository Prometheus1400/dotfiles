import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Replace `path` with `text` without readers ever seeing a partial file. `mode` applies to the file and, when
 * the parent folder has to be created, `dirMode` to the folder.
 */
export function atomicWrite(
  path: string,
  text: string,
  { mode, dirMode }: { readonly mode?: number; readonly dirMode?: number } = {},
): void {
  mkdirSync(dirname(path), { recursive: true, ...(dirMode !== undefined ? { mode: dirMode } : {}) });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", ...(mode !== undefined ? { mode } : {}) });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Whether `error` is Node's "no such file or directory". */
export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
