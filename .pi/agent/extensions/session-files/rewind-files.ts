import { createHash } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { access, lstat, open, realpath, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { matches, type FileChange, type Snapshot } from "./journal.ts";

const MAX_FILE_BYTES = 8 * 1024 * 1024;

export const hash = (value: Buffer | string): string => createHash("sha256").update(value).digest("hex");
const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

const statOrMissing = (path: string): Promise<Stats | null> =>
  lstat(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });

export const canonicalPath = async (path: string): Promise<string> => {
  const info = await statOrMissing(path);
  if (info?.isSymbolicLink()) throw new Error("Symbolic links cannot be rewound");
  // Resolve the leaf too when it exists, so alternate spellings on a
  // case-insensitive filesystem share a journal entry.
  return info ? realpath(path) : join(await realpath(dirname(path)), basename(path));
};

const sameVersion = (a: Stats, b: Stats): boolean =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.mode === b.mode &&
  a.nlink === b.nlink &&
  a.size === b.size &&
  a.mtimeMs === b.mtimeMs &&
  a.ctimeMs === b.ctimeMs;

const withSnapshot = async <T>(
  path: string,
  writable: boolean,
  use: (
    file: {
      snapshot: Snapshot;
      handle: FileHandle;
    } | null,
  ) => T | Promise<T>,
): Promise<T> => {
  if ((await canonicalPath(path)) !== path) throw new Error("File path changed");
  const info = await statOrMissing(path);
  if (!info) return use(null);
  if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) {
    throw new Error("Only regular, singly linked files up to 8 MiB can be rewound");
  }

  const handle = await open(path, (writable ? constants.O_RDWR : constants.O_RDONLY) | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!sameVersion(info, await handle.stat())) throw new Error("File changed while opening it");
    const bytes = Buffer.allocUnsafe(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) throw new Error("File changed while reading it");
      offset += bytesRead;
    }
    if (!sameVersion(info, await lstat(path))) throw new Error("File changed while reading it");
    return await use({ snapshot: { bytes, hash: hash(bytes), mode: info.mode & 0o7777 }, handle });
  } finally {
    await handle.close();
  }
};

export const takeSnapshot = (path: string): Promise<Snapshot | null> => withSnapshot(path, false, file => file?.snapshot ?? null);

export const canRestore = (change: FileChange): Promise<boolean> =>
  withSnapshot(change.path, change.before !== null, async file => {
    if (!file || !matches(file.snapshot, change.after)) return false;
    if (!change.before) await access(dirname(change.path), constants.W_OK | constants.X_OK);
    return true;
  }).catch(() => false);

export const restoreFile = (change: FileChange, stillCurrent: () => boolean): Promise<void> =>
  withSnapshot(change.path, change.before !== null, async file => {
    if (!file || !matches(file.snapshot, change.after) || !stillCurrent()) throw new Error("Files or session changed");
    if (!change.before) {
      await unlink(change.path);
      return;
    }
    // The explicit-position reads leave the offset at zero. Restore through the checked
    // handle to preserve the inode and its permissions.
    await file.handle.writeFile(change.before.bytes);
    await file.handle.truncate(change.before.bytes.length);
  });
