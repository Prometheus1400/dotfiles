import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { constants as fsConstants } from "node:fs";
import { join, resolve } from "node:path";

export type Revision = { n: number; sha256: string };

export const MAX_PLAN_BYTES = 64 * 1024;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const SHA_PATTERN = /^[a-f0-9]{64}$/;

function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function validateId(id: string): void {
  if (!ID_PATTERN.test(id) || id === "." || id === "..") {
    throw new TypeError(`Invalid plan id: ${JSON.stringify(id)}`);
  }
}

function validateRevision(n: number): void {
  if (!Number.isSafeInteger(n) || n < 1) throw new TypeError("Revision number must be a positive safe integer");
}

function checkSize(content: string): Buffer {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.byteLength > MAX_PLAN_BYTES) {
    throw new RangeError(`Plan content exceeds ${MAX_PLAN_BYTES} bytes`);
  }
  return bytes;
}

function ensurePrivateDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error(`Not a directory: ${directory}`);
  chmodSync(directory, 0o700);
}

function directoryExists(directory: string): boolean {
  try {
    if (!lstatSync(directory).isDirectory()) throw new Error(`Not a directory: ${directory}`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, fsConstants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function readBounded(file: string): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }

  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`Not a regular file: ${file}`);
    if (stat.size > MAX_PLAN_BYTES) throw new RangeError(`Plan file exceeds ${MAX_PLAN_BYTES} bytes: ${file}`);

    const buffer = Buffer.alloc(MAX_PLAN_BYTES + 1);
    let length = 0;
    while (length < buffer.byteLength) {
      const count = readSync(fd, buffer, length, buffer.byteLength - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_PLAN_BYTES) throw new RangeError(`Plan file exceeds ${MAX_PLAN_BYTES} bytes: ${file}`);
    return buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

function writeAll(fd: number, bytes: Buffer): void {
  let offset = 0;
  while (offset < bytes.byteLength) offset += writeSync(fd, bytes, offset, bytes.byteLength - offset);
}

function atomicReplace(file: string, directory: string, bytes: Buffer): void {
  const temporary = join(directory, `.draft-${process.pid}-${randomBytes(8).toString("hex")}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
    writeAll(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    chmodSync(temporary, 0o600);
    renameSync(temporary, file);
    syncDirectory(directory);
  } finally {
    if (fd !== undefined) closeSync(fd);
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

function createImmutable(file: string, directory: string, bytes: Buffer): boolean {
  let fd: number | undefined;
  let created = false;
  try {
    fd = openSync(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
    created = true;
    writeAll(fd, bytes);
    fsyncSync(fd);
    chmodSync(file, 0o444);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    syncDirectory(directory);
    return true;
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    if (!created && (error as NodeJS.ErrnoException).code === "EEXIST") return false;
    if (created) {
      try {
        unlinkSync(file);
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") throw cleanupError;
      }
    }
    throw error;
  }
}

function withPlanLock<T>(directory: string, action: () => T): T {
  const lock = join(directory, ".store-lock");
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(
      `Plan store is busy: another writer holds ${lock}. If no writer is active, remove this stale lock directory and retry.`,
    );
  }

  try {
    return action();
  } finally {
    rmdirSync(lock);
  }
}

export function createPlanStore(root: string) {
  const directory = resolve(root);

  function planDirectory(id: string): string {
    validateId(id);
    return join(directory, id);
  }

  function existingPlanDirectory(id: string): string {
    const planDir = planDirectory(id);
    if (!lstatSync(planDir).isDirectory()) throw new Error(`Not a plan directory: ${planDir}`);
    return planDir;
  }

  function ensurePrivatePlanDirectory(id: string): string {
    const planDir = existingPlanDirectory(id);
    chmodSync(planDir, 0o700);
    return planDir;
  }

  function createRestoredPlanDirectory(id: string): string {
    const planDir = planDirectory(id);
    ensurePrivateDirectory(directory);
    try {
      mkdirSync(planDir, { mode: 0o700 });
      syncDirectory(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!lstatSync(planDir).isDirectory()) throw new Error(`Not a plan directory: ${planDir}`);
    chmodSync(planDir, 0o700);
    return planDir;
  }

  function filePath(id: string, n?: number): string {
    validateId(id);
    if (n === undefined) return join(directory, id, "draft.md");
    validateRevision(n);
    return join(directory, id, `r${n}.md`);
  }

  return {
    create(title: string): string {
      const slug =
        title
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48)
          .replace(/-+$/g, "") || "plan";
      ensurePrivateDirectory(directory);
      const date = new Date().toISOString().slice(0, 10);
      for (let attempt = 0; attempt < 20; attempt++) {
        const id = `${date}-${slug}-${randomBytes(2).toString("hex")}`;
        try {
          mkdirSync(planDirectory(id), { mode: 0o700 });
          chmodSync(planDirectory(id), 0o700);
          syncDirectory(directory);
          return id;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      throw new Error("Could not generate a unique plan id");
    },

    path(id: string, n?: number): string {
      return filePath(id, n);
    },

    read(id: string, n?: number): { content: string; sha256: string } | undefined {
      const file = filePath(id, n);
      if (!directoryExists(directory)) return undefined;
      try {
        existingPlanDirectory(id);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
      const bytes = readBounded(file);
      if (bytes === undefined) return undefined;
      const content = bytes.toString("utf8");
      return { content, sha256: sha256(bytes) };
    },

    save(id: string, content: string, expectedSha: string | undefined): { content: string; sha256: string } {
      const bytes = checkSize(content);
      validateId(id);
      ensurePrivateDirectory(directory);
      const planDir = ensurePrivatePlanDirectory(id);
      return withPlanLock(planDir, () => {
        const file = filePath(id);
        const existing = readBounded(file);
        const currentSha = existing === undefined ? undefined : sha256(existing);
        if (currentSha !== expectedSha) throw new Error("Draft changed since it was read; read it again before saving");
        atomicReplace(file, planDir, bytes);
        return { content, sha256: sha256(bytes) };
      });
    },

    submit(id: string, expectedSha: string, minRevision = 1): Revision {
      if (!SHA_PATTERN.test(expectedSha)) throw new TypeError("Expected sha256 must be 64 lowercase hexadecimal characters");
      validateRevision(minRevision);
      validateId(id);
      ensurePrivateDirectory(directory);
      const planDir = ensurePrivatePlanDirectory(id);
      return withPlanLock(planDir, () => {
        const draft = readBounded(filePath(id));
        if (draft === undefined) throw new Error("No draft to submit");
        const draftSha = sha256(draft);
        if (draftSha !== expectedSha) throw new Error("Draft changed since it was read; read it again before submitting");

        const names = readdirSync(planDir);
        let n =
          names.reduce((max, name) => {
            const match = /^r([1-9][0-9]*)\.md$/.exec(name);
            const value = match ? Number(match[1]) : 0;
            return Number.isSafeInteger(value) ? Math.max(max, value) : max;
          }, 0) + 1;
        n = Math.max(n, minRevision);
        while (true) {
          if (!Number.isSafeInteger(n)) throw new RangeError("No further safe revision number is available");
          const file = filePath(id, n);
          if (createImmutable(file, planDir, draft)) return { n, sha256: draftSha };
          n++;
        }
      });
    },

    restore(id: string, revision: Revision, content: string): void {
      validateRevision(revision.n);
      if (!SHA_PATTERN.test(revision.sha256)) throw new TypeError("Revision sha256 must be 64 lowercase hexadecimal characters");
      const bytes = checkSize(content);
      const contentSha = sha256(bytes);
      if (contentSha !== revision.sha256) throw new Error("Recovery content does not match the revision sha256");

      const planDir = createRestoredPlanDirectory(id);
      withPlanLock(planDir, () => {
        const file = filePath(id, revision.n);
        const existing = readBounded(file);
        if (existing !== undefined) {
          if (!existing.equals(bytes)) throw new Error(`Revision r${revision.n} already exists with different bytes`);
          return;
        }

        if (!createImmutable(file, planDir, bytes)) {
          const now = readBounded(file);
          if (now?.equals(bytes)) return;
          throw new Error(`Revision r${revision.n} already exists with different bytes`);
        }
      });
    },

    list(): string[] {
      if (!directoryExists(directory)) return [];
      return readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && ID_PATTERN.test(entry.name) && entry.name !== "." && entry.name !== "..")
        .map(entry => entry.name)
        .sort()
        .reverse();
    },
  };
}

export function planTitle(markdown: string): string | undefined {
  const match = /^ {0,3}#(?!#)[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(markdown);
  const title = match?.[1]?.trim();
  return title || undefined;
}
