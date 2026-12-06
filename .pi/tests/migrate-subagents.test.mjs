import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("../scripts/migrate-subagents.mjs", import.meta.url));
const fixture = t => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-subagents-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    write(path, text) {
      const target = join(dir, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
      return target;
    },
    run(...args) {
      return spawnSync(process.execPath, [script, ...args], {
        env: { ...process.env, PI_CODING_AGENT_DIR: dir },
        encoding: "utf8",
      });
    },
  };
};

const jsonl = (...entries) => `${entries.map(entry => JSON.stringify(entry)).join("\n")}\n`;

test("migrates settings symlinks, project definitions, nested sessions and tool history", t => {
  const { dir, write, run } = fixture(t);
  const settings = write(
    "stowed/settings.json",
    JSON.stringify({ agents: { blockedModels: ["foo/bar"] }, quietTranscript: { highlights: { agent: true, subagent: false } } }),
  );
  symlinkSync(settings, join(dir, "settings.json"));
  write("repo/.pi/agents/review.md", "definition");
  const untouched = '{ "type": "session", "id": "agent-id" }\n';
  const root = write(
    "sessions/workspace/root.jsonl",
    untouched +
      jsonl(
        null,
        {
          type: "message",
          message: {
            role: "assistant",
            content: [
              { type: "toolCall", name: "agent", arguments: { agent: "review", task: "text" } },
              { type: "toolCall", name: "constructor" },
            ],
          },
        },
        { type: "message", message: { role: "toolResult", toolName: "agent" } },
        { type: "custom_message", customType: "agents-complete", content: "Agent done: review" },
        { type: "custom_message", customType: "subagents-question", content: "Question\n\nAnswer using agent_reply." },
        { type: "custom", customType: "agents-answer", data: { agentPath: "review" } },
      ),
  );
  const time = new Date("2024-01-01T00:00:00Z");
  utimesSync(root, time, time);
  const child = write("sessions/workspace/root.agents/child.jsonl", jsonl({ type: "session", parentSession: root }));
  write("sessions/workspace/root.agents/child.agents/nested.jsonl", jsonl({ type: "session", parentSession: child }));
  const project = join(dir, "repo");
  const preview = run("--dry-run", "--project", project);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would migrate 2 transcript folders and 6 entries/);
  assert.ok(existsSync(child));
  assert.ok(JSON.parse(readFileSync(settings, "utf8")).agents);
  const result = run("--project", project);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(lstatSync(join(dir, "settings.json")).isSymbolicLink());
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")), {
    subagents: { blockedModels: [{ model: "foo/bar" }] },
    quietTranscript: { highlights: { subagent: false } },
  });
  assert.ok(existsSync(join(project, ".pi/subagents/review.md")));
  const text = readFileSync(root, "utf8");
  assert.ok(text.startsWith(untouched));
  assert.equal(statSync(root).mtimeMs, time.getTime());
  const [, , call, resultEntry, complete, question, answer] = text.trimEnd().split("\n").map(JSON.parse);
  assert.deepEqual(call.message.content, [
    { type: "toolCall", name: "subagent", arguments: { definition: "review", task: "text" } },
    { type: "toolCall", name: "constructor" },
  ]);
  assert.equal(resultEntry.message.toolName, "subagent");
  assert.equal(complete.customType, "subagents-complete");
  assert.equal(complete.content, "Subagent done: review");
  assert.match(question.content, /Answer using subagent_reply\.$/);
  assert.deepEqual(answer.data, { subagentPath: "review" });
  const nested = join(dir, "sessions/workspace/root.subagents/child.subagents/nested.jsonl");
  assert.equal(JSON.parse(readFileSync(nested, "utf8")).parentSession, join(dir, "sessions/workspace/root.subagents/child.jsonl"));
  assert.match(run("--project", project).stdout, /Migrated 0 transcript folders and 0 entries/);
});

test("reports collisions without overwriting either definition directory and excludes a session subtree", t => {
  const { dir, write, run } = fixture(t);
  write("agents/old.md", "old");
  write("subagents/new.md", "new");
  const root = write("sessions/root.jsonl", jsonl({ customType: "agents-complete" }));
  const child = write("sessions/root.agents/child.jsonl", jsonl({ customType: "agents-answer" }));
  const result = run("--exclude", root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /destination exists/);
  assert.equal(readFileSync(join(dir, "agents/old.md"), "utf8"), "old");
  assert.equal(readFileSync(join(dir, "subagents/new.md"), "utf8"), "new");
  assert.match(readFileSync(root, "utf8"), /"agents-complete"/);
  assert.match(readFileSync(child, "utf8"), /"agents-answer"/);
});
