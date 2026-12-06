import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { run } from "../../lib/exec.ts";
import { collectChanges, discoverCheckouts } from "../changes.ts";

const git = (cwd: string, ...args: string[]) =>
  run("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgSign=false", ...args], {
    cwd,
    timeoutMs: 10_000,
  });

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "pi-changed-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("discovers immediate checkouts and preserves the name of a symlinked linked worktree", async t => {
  const root = await fixture(t);
  const project = join(root, "project");
  const nested = join(project, "local repo");
  const checkout = join(root, "worktree");
  await git(root, "init", "-q");
  await git(root, "commit", "-qm", "initial", "--allow-empty");
  await mkdir(nested, { recursive: true });
  await mkdir(join(project, "ordinary"));
  await git(nested, "init", "-q");
  await git(root, "worktree", "add", "-q", "--detach", checkout);
  await symlink(checkout, join(project, "linked worktree"), "dir");
  await symlink(join(root, "missing"), join(project, "broken"), "dir");
  assert.deepEqual(await discoverCheckouts(project), [
    { name: ".", cwd: project },
    { name: "linked worktree", cwd: join(project, "linked worktree") },
    { name: "local repo", cwd: nested },
  ]);
  await writeFile(join(checkout, "example.txt"), "linked only\n");
  assert.deepEqual(await collectChanges(join(project, "linked worktree")), {
    files: [{ path: join(project, "linked worktree", "example.txt"), line: 1, label: "untracked" }],
    deleted: [],
  });
});

test("scopes the unstaged diff and untracked files to the selected folder", async t => {
  const root = await fixture(t);
  const project = join(root, "project");
  const mixed = join(project, "file\twith space.txt");
  await git(root, "init", "-q");
  await mkdir(project);
  await writeFile(join(root, ".gitignore"), "*.ignored\n");
  await writeFile(join(root, "outside.txt"), "original\n");
  await writeFile(join(project, "staged.txt"), "original\n");
  await writeFile(join(project, "deleted.txt"), "original\n");
  await writeFile(mixed, "one\ntwo\nthree\nfour\n");
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "initial");
  await writeFile(join(project, "staged.txt"), "staged\n");
  await writeFile(mixed, "staged\ntwo\nthree\nfour\n");
  await git(project, "add", ".");
  await writeFile(mixed, "staged\ntwo\nthree\nunstaged\n");
  await writeFile(join(root, "outside.txt"), "outside unstaged\n");
  await writeFile(join(root, "outside-new.txt"), "outside untracked\n");
  await writeFile(join(project, "new.txt"), "untracked\n");
  await writeFile(join(project, "new.ignored"), "ignored\n");
  await rm(join(project, "deleted.txt"));
  assert.deepEqual(await collectChanges(project), {
    files: [
      { path: mixed, line: 4, label: "unstaged" },
      { path: join(project, "new.txt"), line: 1, label: "untracked" },
    ],
    deleted: ["deleted.txt"],
  });
});

test("distinguishes a clean checkout from a directory without a repo", async t => {
  const root = await fixture(t);
  await assert.rejects(collectChanges(root), /not a git repository/i);
  await git(root, "init", "-q");
  assert.deepEqual(await collectChanges(root), { files: [], deleted: [] });
});
