// Chip title lookups: the persisted Drive title cache, the on-demand Drive MCP connection, bounded PR lookups,
// and per-key retry backoff. Independent of Pi registration.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { cleanPreview } from "./chips.ts";
import type { McpClient } from "./mcp.ts";
import type { Chip, Lookup } from "./types.ts";

export type LookupLimits = { readonly driveCallMs: number; readonly driveIdleMs: number; readonly maxPendingPrs: number };

export type LookupDeps = {
  readonly cachePath: string;
  readonly openServer: () => Promise<McpClient>;
  readonly lookupPr: (url: string, cwd: string) => Promise<string>;
  readonly limits: () => LookupLimits;
};

export type Lookups = {
  /** The known title for a chip, if any. */
  previewFor(chip: Chip): string | undefined;
  /** Starts a background lookup unless one is running, the title is known, or the key is backing off. */
  fetch(chip: Chip, cwd: string): void;
  /** The running lookup for `key`; it resolves true when it found a title. */
  pending(key: string): Promise<boolean> | undefined;
  readonly busy: boolean;
  /** Stops the Drive server; later lookups resolve false. */
  shutdown(): void;
};

const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 5 * 60_000;

export const loadCache = (cachePath: string): Map<string, string> => {
  try {
    const data = JSON.parse(readFileSync(cachePath, "utf8")) as Record<string, unknown>;
    return new Map(Object.entries(data).flatMap(([id, title]) => (typeof title === "string" ? [[id, cleanPreview(title)]] : [])));
  } catch {
    return new Map();
  }
};

export const saveCache = (cachePath: string, titles: ReadonlyMap<string, string>): void => {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(titles)));
    renameSync(tmp, cachePath);
  } catch {
    /* the cache is an optimization */
  }
};

type Backoff = { readonly retryAt: number; readonly delayMs: number };

/** The next backoff after a failure: 30 s, doubling to 5 min. */
export const nextBackoff = (previous: Backoff | undefined, now: number): Backoff => {
  const delayMs = previous ? Math.min(previous.delayMs * 2, MAX_RETRY_MS) : FIRST_RETRY_MS;
  return { retryAt: now + delayMs, delayMs };
};

type Connection = { client: Promise<McpClient>; idle?: ReturnType<typeof setTimeout> };

export function createLookups({ cachePath, openServer, lookupPr, limits }: LookupDeps): Lookups {
  const titles = loadCache(cachePath);
  const previews = new Map<string, string>();
  const failures = new Map<string, Backoff>();
  const inflight = new Map<string, Promise<boolean>>();
  let server: Connection | undefined;
  let active = true;
  let pendingPrs = 0;

  const stop = () => {
    const connection = server;
    if (!connection) return;
    server = undefined;
    clearTimeout(connection.idle);
    void connection.client.then(
      client => client.close(),
      () => {},
    );
  };
  const connect = () => {
    const connection: Connection = server ?? { client: Promise.resolve().then(openServer) };
    if (!server) {
      server = connection;
      void connection.client.catch(() => {
        if (server === connection) stop();
      });
    }
    clearTimeout(connection.idle);
    connection.idle = setTimeout(stop, limits().driveIdleMs);
    connection.idle.unref?.();
    return connection.client;
  };
  const request = (lookup: Lookup, cwd: string) =>
    lookup.kind === "pr"
      ? lookupPr(lookup.url, cwd)
      : connect().then(client => client.call(lookup.tool, lookup.args, limits().driveCallMs));

  const previewFor = ({ key, lookup }: Chip) => (lookup?.kind === "drive" ? titles : previews).get(key);
  const fail = (key: string) => failures.set(key, nextBackoff(failures.get(key), Date.now()));

  const fetch = (chip: Chip, cwd: string): void => {
    const { key, lookup } = chip;
    const failure = failures.get(key);
    if (!lookup || inflight.has(key) || previewFor(chip) || (failure && Date.now() < failure.retryAt)) return;
    const isPr = lookup.kind === "pr";
    if (isPr && pendingPrs >= limits().maxPendingPrs) return;
    if (isPr) pendingPrs++;
    const pending = Promise.resolve()
      .then(() => (active ? request(lookup, cwd) : undefined))
      .then(result => {
        if (!active || result === undefined) return false;
        const preview = lookup.read(result);
        const label = preview && cleanPreview(preview);
        if (!label) {
          fail(key);
          return false;
        }
        failures.delete(key);
        if (lookup.kind === "drive") {
          titles.set(key, label);
          saveCache(cachePath, titles);
        } else {
          previews.set(key, label);
        }
        return true;
      })
      .catch(() => {
        if (active) fail(key);
        return false;
      })
      .finally(() => {
        if (isPr) pendingPrs--;
        inflight.delete(key);
      });
    inflight.set(key, pending);
  };

  return {
    previewFor,
    fetch,
    pending: key => inflight.get(key),
    get busy() {
      return inflight.size > 0;
    },
    shutdown() {
      active = false;
      stop();
    },
  };
}
