import type { UserMessage } from '@earendil-works/pi-ai';

export type Fingerprint = Readonly<{ hash: string; mode: number }>;
export type Snapshot = Fingerprint & Readonly<{ bytes: Buffer }>;
export type FileChange = Readonly<{ path: string; before: Snapshot | null; after: Fingerprint }>;

type Bookmark = Readonly<{ id: number; label: string; start: number; prompt: UserMessage }>;
export type RewindChoice = Readonly<{
  bookmark: Bookmark;
  files: readonly FileChange[];
  gap: string | undefined;
}>;

export const matches = (a: Fingerprint | null, b: Fingerprint | null): boolean =>
  a === b || (a !== null && b !== null && a.hash === b.hash && a.mode === b.mode);

const plan = (bookmark: Bookmark, changes: readonly FileChange[]): RewindChoice => {
  const byPath = new Map<string, FileChange>();
  let gap: string | undefined;
  for (let i = bookmark.start; i < changes.length; i++) {
    const change = changes[i];
    const earlier = byPath.get(change.path);
    if (earlier && !matches(earlier.after, change.before)) gap ??= change.path;
    byPath.set(change.path, earlier ? { ...change, before: earlier.before } : change);
  }
  return { bookmark, files: [...byPath.values()].filter(({ before, after }) => !matches(before, after)), gap };
};

const size = ({ before }: FileChange): number => before?.bytes.length ?? 0;

export const createJournal = (limits = { bytes: 32 * 1024 * 1024, writes: 1024, prompts: 50 }) => {
  let changes: FileChange[] = [];
  let bookmarks: Bookmark[] = [];
  let bytes = 0;
  let nextId = 1;
  let revision = 0;
  let generation = 0;
  let notice: string | undefined;

  const prune = () => {
    let cut = 0;
    while (cut < changes.length && (bytes > limits.bytes || changes.length - cut > limits.writes)) {
      bytes -= size(changes[cut++]);
    }
    const kept = bookmarks.filter(({ start }) => start >= cut).slice(-limits.prompts);
    if (kept.length < bookmarks.length) notice = 'Older rewind history reached the memory limit';
    const start = kept[0]?.start ?? changes.length;
    if (start > 0) {
      for (let i = cut; i < start; i++) bytes -= size(changes[i]);
      changes = changes.slice(start);
    }
    bookmarks = kept.map((bookmark) => ({ ...bookmark, start: bookmark.start - start }));
  };

  return {
    get active() { return bookmarks.length > 0; },
    get revision() { return revision; },
    get generation() { return generation; },
    get notice() { return notice; },
    bookmark(label: string, prompt: UserMessage) {
      bookmarks.push({ id: nextId++, label, prompt, start: changes.length });
      revision++;
      prune();
    },
    record(change: FileChange) {
      if (!bookmarks.length || matches(change.before, change.after)) return;
      changes.push(change);
      bytes += size(change);
      revision++;
      prune();
    },
    choices(): RewindChoice[] {
      return bookmarks.map((bookmark) => plan(bookmark, changes));
    },
    commit({ bookmark }: RewindChoice) {
      for (const change of changes.splice(bookmark.start)) bytes -= size(change);
      // The conversation can still be moved to this prompt after its files are restored.
      bookmarks = bookmarks.filter(({ id }) => id <= bookmark.id);
      prune();
      revision++;
      generation++;
    },
    forget(bookmark: Bookmark) {
      bookmarks = bookmarks.filter(({ id }) => id !== bookmark.id);
      prune();
      revision++;
    },
    reset(reason?: string) {
      changes = [];
      bookmarks = [];
      bytes = 0;
      nextId = 1;
      revision++;
      generation++;
      notice = reason;
    },
  };
};
