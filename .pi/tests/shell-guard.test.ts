import { strict as assert } from "node:assert";
import { homedir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import shellGuard from "../agent/extensions/shell-guard/index.ts";
import { danger } from "../agent/extensions/shell-guard/policy.ts";

const cwd = `${homedir()}/src/example`;
test("flags high-impact filesystem and disk operations without running them", async () => {
  for (const command of [
    "rm -r /",
    "rm -rf ~",
    'sudo -u root /bin/rm --recursive -- "$HOME"',
    "rm -rf ./*",
    "rm -rf ../",
    'rm -r "$PWD"',
    "rm -r .git",
    'rm -rf "$destination"',
    "cd someplace && rm -r .",
    "env FOO=1 rm -rf /",
    "sudo diskutil eraseDisk HFS+ blank /dev/disk9",
    "sudo dd if=image of=/dev/rdisk9",
    "mkfs.ext4 /dev/sdb1",
    'echo "$(rm -rf ../)"',
    'command bash -lc "rm -rf ~"',
    "if true; then rm -rf /; fi",
  ])
    assert.ok(await danger(command, cwd), command);
});

test("leaves routine commands, previews, and quoted examples alone", async () => {
  for (const command of [
    "rm one-file",
    "rm -rf ./node_modules dist build",
    "rm -r ./tmp/*",
    'rm -r "*"',
    "git reset --hard HEAD~",
    "git clean -xfd",
    "git push --force",
    "git push --mirror",
    "git status",
    'git commit -m "git reset --hard"',
    "sudo -v",
    "diskutil list",
    "dd if=/dev/zero of=fixture bs=1 count=1",
    'echo "rm -rf /"; # git clean -fd',
    "python3 - <<'PY'\nprint('git push --force')\nPY",
    'rg "diskutil eraseDisk"',
    "command -v rm",
    'bash -c "npm test"',
  ])
    assert.equal(await danger(command, cwd), undefined, command);
});

test("additional protected directories add targets without weakening built-in protection", async () => {
  const protectedDir = resolve(homedir(), "shell-guard-protected-test");
  assert.equal(await danger("rm -rf ~/shell-guard-protected-test", cwd), undefined);
  assert.ok(await danger("rm -rf ~/shell-guard-protected-test", cwd, [protectedDir]));
  assert.equal(await danger("rm -rf ~/other-test-dir", cwd, [protectedDir]), undefined);
  assert.ok(await danger("rm -rf ~/work", cwd, [resolve(homedir(), "work/keep")]));
  assert.ok(await danger("rm -rf ../", cwd, [protectedDir]));
});

test("prompts once per invocation and denies cancel, Escape, and unattended calls", async () => {
  const hooks = new Map();
  shellGuard({
    on: (name: Parameters<ExtensionAPI["on"]>[0], handler: Parameters<ExtensionAPI["on"]>[1]) => hooks.set(name, handler),
  } as unknown as Parameters<typeof shellGuard>[0]);
  let choice: string | undefined = "Run once",
    asks = 0;
  const ctx = {
    cwd,
    hasUI: true,
    ui: {
      select: async (_title: string, options: string[]) => {
        assert.deepEqual(options, ["Cancel", "Run once"]);
        asks++;
        return choice;
      },
    },
  };
  const bash = (command: string) => hooks.get("tool_call")({ toolName: "bash", input: { command } }, ctx);
  assert.equal(await bash("rm -rf dist"), undefined);
  assert.equal(await bash("rm -rf ../"), undefined);
  choice = undefined;
  assert.equal((await bash("rm -rf ../")).block, true);
  choice = "Cancel";
  assert.equal((await hooks.get("user_bash")({ command: "rm -rf ~", cwd }, ctx)).result.cancelled, true);
  const process = (action: string) =>
    hooks.get("tool_call")({ toolName: "process", input: { action, cwd: "../", command: "rm -rf ./*" } }, ctx);
  assert.equal(await process("list"), undefined);
  assert.equal((await process("start")).block, true);
  ctx.hasUI = false;
  assert.equal((await bash("rm -rf /")).block, true);
  assert.equal(asks, 4);
});
