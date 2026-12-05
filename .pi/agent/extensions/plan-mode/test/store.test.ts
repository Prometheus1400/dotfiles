import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { createPlanStore, MAX_PLAN_BYTES, planTitle } from "../store.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function store() {
  const root = mkdtempSync(join(tmpdir(), "plan-store-test-"));
  roots.push(root);
  chmodSync(root, 0o755);
  return { root, plans: createPlanStore(root) };
}

function hash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

test("create makes a private date-and-slug directory and path validates identifiers", () => {
  const { root, plans } = store();
  assert.equal(statSync(root).mode & 0o777, 0o755);
  const id = plans.create("Résumé: uploader retries!");
  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.match(id, /^\d{4}-\d{2}-\d{2}-resume-uploader-retries-[a-f0-9]{4}$/);
  assert.equal(statSync(join(root, id)).mode & 0o777, 0o700);
  assert.equal(plans.read(id), undefined);
  assert.equal(plans.path(id), join(root, id, "draft.md"));
  assert.equal(plans.path(id, 2), join(root, id, "r2.md"));
  assert.throws(() => plans.path("../escape"), /Invalid plan id/);
  assert.throws(() => plans.path("safe", 0), /positive safe integer/);
});

test("save atomically creates and replaces a draft with optimistic stale-write checks", () => {
  const { plans } = store();
  const id = plans.create("Draft");
  const first = plans.save(id, "# First\n", undefined);
  assert.equal(statSync(plans.path(id)).mode & 0o777, 0o600);
  assert.deepEqual(first, { content: "# First\n", sha256: hash("# First\n") });
  assert.deepEqual(plans.read(id), first);

  const second = plans.save(id, "# Second\n", first.sha256);
  assert.deepEqual(plans.read(id), second);
  assert.throws(() => plans.save(id, "stale", first.sha256), /changed since it was read/);

  writeFileSync(plans.path(id), "external edit");
  assert.throws(() => plans.save(id, "stale", second.sha256), /changed since it was read/);
  const observed = plans.read(id)!;
  const saved = plans.save(id, "# Accepted\n", observed.sha256);
  assert.equal(saved.content, "# Accepted\n");
});

test("a held writer lock fails immediately with stale-lock recovery guidance", () => {
  const { root, plans } = store();
  const id = plans.create("Locked");
  plans.save(id, "draft", undefined);
  const lock = join(root, id, ".store-lock");
  mkdirSync(lock);
  assert.throws(() => plans.save(id, "next", hash("draft")), /busy.*remove this stale lock directory and retry/);
});

test("save requires absence when expected sha is undefined and enforces the byte cap", () => {
  const { plans } = store();
  const id = plans.create("Draft");
  plans.save(id, "exists", undefined);
  assert.throws(() => plans.save(id, "overwrite", undefined), /changed since it was read/);
  assert.throws(() => plans.save(id, "x".repeat(MAX_PLAN_BYTES + 1), undefined), /exceeds/);
  assert.throws(() => plans.save(id, "é".repeat(MAX_PLAN_BYTES / 2 + 1), undefined), /exceeds/);
  assert.equal(MAX_PLAN_BYTES, 65_536);
});

test("submit freezes exact draft bytes in an increasing, read-only revision", () => {
  const { plans } = store();
  const id = plans.create("Revision");
  assert.throws(() => plans.submit(id, hash("")), /No draft/);
  const content = "# Plan\n\nExact bytes.\n";
  const draft = plans.save(id, content, undefined);
  const revision = plans.submit(id, draft.sha256);
  assert.deepEqual(revision, { n: 1, sha256: hash(content) });
  assert.equal(readFileSync(plans.path(id, revision.n), "utf8"), content);
  assert.equal(statSync(plans.path(id, revision.n)).mode & 0o777, 0o444);

  writeFileSync(plans.path(id, 2), "occupied");
  const revisedDraft = plans.save(id, "revision 2", draft.sha256);
  assert.deepEqual(plans.submit(id, revisedDraft.sha256), { n: 3, sha256: hash("revision 2") });
  assert.throws(() => plans.submit(id, draft.sha256), /changed since it was read/);
});

test("submit honors a minimum revision when earlier files were deleted", () => {
  const { plans } = store();
  const id = plans.create("Minimum revision");
  const firstDraft = plans.save(id, "first", undefined);
  assert.deepEqual(plans.submit(id, firstDraft.sha256), { n: 1, sha256: hash("first") });
  rmSync(plans.path(id, 1));
  const nextDraft = plans.save(id, "next", firstDraft.sha256);
  assert.deepEqual(plans.submit(id, nextDraft.sha256, 2), { n: 2, sha256: hash("next") });
  assert.throws(() => plans.submit(id, nextDraft.sha256, 0), /positive safe integer/);
});

test("submit rejects mismatched hashes", () => {
  const { plans } = store();
  const id = plans.create("Mismatch");
  plans.save(id, "draft", undefined);
  assert.throws(() => plans.submit(id, hash("other")), /changed since it was read/);
  assert.throws(() => plans.submit(id, "bad"), /64 lowercase hexadecimal/);
});

test("restore only creates a missing matching revision and never replaces changed bytes", () => {
  const { root, plans } = store();
  const id = plans.create("Restore");
  const content = "recovery bytes\n";
  const revision = { n: 4, sha256: hash(content) };
  rmSync(join(root, id), { recursive: true });
  plans.restore(id, revision, content);
  assert.equal(readFileSync(plans.path(id, 4), "utf8"), content);
  assert.equal(statSync(plans.path(id, 4)).mode & 0o777, 0o444);
  plans.restore(id, revision, content);
  assert.throws(() => plans.restore(id, revision, "different"), /does not match/);

  chmodSync(plans.path(id, 4), 0o644);
  writeFileSync(plans.path(id, 4), "changed on disk");
  assert.throws(() => plans.restore(id, revision, content), /different bytes/);
  assert.equal(readFileSync(plans.path(id, 4), "utf8"), "changed on disk");
});

test("restore creates a missing private root and plan directory", () => {
  const base = mkdtempSync(join(tmpdir(), "plan-store-restore-"));
  roots.push(base);
  const root = join(base, "plans");
  const plans = createPlanStore(root);
  const content = "restored plan";
  plans.restore("2025-01-01-restored-a1b2", { n: 1, sha256: hash(content) }, content);
  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.equal(statSync(join(root, "2025-01-01-restored-a1b2")).mode & 0o777, 0o700);
  assert.equal(plans.read("2025-01-01-restored-a1b2", 1)?.content, content);
});

test("read is bounded, reports missing files, and surfaces non-missing errors", () => {
  const { plans } = store();
  assert.equal(plans.read("missing-plan"), undefined);
  const id = plans.create("Bounded");
  assert.equal(plans.read(id), undefined);
  writeFileSync(plans.path(id), "x".repeat(MAX_PLAN_BYTES + 1));
  assert.throws(() => plans.read(id), /exceeds/);
  rmSync(plans.path(id));
  mkdirSync(plans.path(id));
  assert.throws(() => plans.read(id), /Not a regular file/);
});

test("read rejects a FIFO without blocking before checking its file type", t => {
  const { root, plans } = store();
  const id = plans.create("FIFO");
  const fifo = plans.path(id);
  const madeFifo = spawnSync("mkfifo", [fifo]);
  if (madeFifo.error || madeFifo.status !== 0) {
    t.skip("mkfifo is unavailable");
    return;
  }

  const storeUrl = JSON.stringify(new URL("../store.ts", import.meta.url).href);
  const script = `import { createPlanStore } from ${storeUrl};\ntry { createPlanStore(${JSON.stringify(root)}).read(${JSON.stringify(id)}); process.exitCode = 2; } catch (error) { if (!String(error).includes("Not a regular file")) throw error; }`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 1_500 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
});

test("creating a store, path, read, and list do not create a missing root", () => {
  const base = mkdtempSync(join(tmpdir(), "plan-store-lazy-"));
  roots.push(base);
  const root = join(base, "plans");
  const plans = createPlanStore(root);
  assert.equal(plans.path("safe"), join(root, "safe", "draft.md"));
  assert.equal(plans.read("safe"), undefined);
  assert.deepEqual(plans.list(), []);
  assert.throws(() => plans.read("../unsafe"), /Invalid plan id/);
  assert.equal(statSync(base).isDirectory(), true);
  assert.throws(() => statSync(root), { code: "ENOENT" });
});

test("read and list do not change existing directory permissions", () => {
  const { root, plans } = store();
  const id = plans.create("Read-only lookup");
  chmodSync(root, 0o755);
  chmodSync(join(root, id), 0o755);
  assert.equal(plans.read(id), undefined);
  plans.list();
  assert.equal(statSync(root).mode & 0o777, 0o755);
  assert.equal(statSync(join(root, id)).mode & 0o777, 0o755);
});

test("list returns only safe plan directories, newest lexicographic first", () => {
  const { root, plans } = store();
  mkdirSync(join(root, "2025-01-01-older-a1b2"));
  mkdirSync(join(root, "2025-02-01-newer-a1b2"));
  mkdirSync(join(root, "unsafe.name"));
  writeFileSync(join(root, "not-a-directory"), "x");
  assert.deepEqual(plans.list(), ["2025-02-01-newer-a1b2", "2025-01-01-older-a1b2"]);
});

test("planTitle returns the first Markdown H1", () => {
  assert.equal(planTitle("intro\n\n# Retry the uploader ##\n## Details\n"), "Retry the uploader");
  assert.equal(planTitle("### not an H1\n# Actual title\n"), "Actual title");
  assert.equal(planTitle("no title\n"), undefined);
  assert.equal(planTitle("#   \n"), undefined);
});
