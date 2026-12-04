#!/usr/bin/env node
// Run with Pi closed. Use --dry-run to preview, and --project <repo> for each
// project whose .pi settings and definitions should be migrated.
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const dryRun = process.argv.includes("--dry-run");
const piDir = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"));
const projects = new Set();
const excluded = new Set();
for (let i = 2; i < process.argv.length; i++) {
  const flag = process.argv[i];
  if (flag === "--dry-run") continue;
  const value = process.argv[++i];
  if (!value || value.startsWith("--") || !["--project", "--exclude"].includes(flag)) {
    throw new Error("Usage: migrate-subagents.mjs [--dry-run] [--project <repo>] [--exclude <session.jsonl>]");
  }
  (flag === "--project" ? projects : excluded).add(resolve(value));
}

const TOOLS = new Map([
  ["agent", "subagent"],
  ["agent_message", "subagent_message"],
  ["agent_status", "subagent_status"],
  ["agent_stop", "subagent_stop"],
  ["agent_reply", "subagent_reply"],
]);
const TYPES = new Map([
  ["agents-complete", "subagents-complete"],
  ["agents-question", "subagents-question"],
  ["agents-answer", "subagents-answer"],
]);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const onDisk = path => existsSync(path) || lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const reportConflict = path => {
  console.warn(`Not migrated: ${path}. Resolve the conflict and rerun.`);
  process.exitCode = 1;
};
const replace = (file, content, preserveTimes = false) => {
  if (dryRun) return;
  // Keep Stow links intact and never replace a transcript with a partially written file.
  const path = realpathSync(file);
  const { mode, atime, mtime } = statSync(path);
  const tempDir = mkdtempSync(join(dirname(path), ".migrate-subagents-"));
  const temp = join(tempDir, "data");
  try {
    writeFileSync(temp, content, { mode });
    if (preserveTimes) utimesSync(temp, atime, mtime);
    renameSync(temp, path);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
};
const move = (from, to) => {
  if (onDisk(to)) {
    reportConflict(`${from} → ${to} (destination exists)`);
    return false;
  }
  if (!dryRun) renameSync(from, to);
  return true;
};

const migrateSettings = path => {
  if (!existsSync(path)) return;
  const settings = JSON.parse(readFileSync(path, "utf8"));
  if (!record(settings)) throw new Error(`${path}: expected a settings object`);
  let changed = false;
  if (Object.hasOwn(settings, "agents")) {
    if (Object.hasOwn(settings, "subagents")) {
      reportConflict(`${path} (both agents and subagents are set; merge them under subagents)`);
    } else {
      settings.subagents = settings.agents;
      delete settings.agents;
      changed = true;
    }
  }
  if (Array.isArray(settings.subagents?.blockedModels) && settings.subagents.blockedModels.some(item => typeof item === "string")) {
    settings.subagents.blockedModels = settings.subagents.blockedModels.map(item => (typeof item === "string" ? { model: item } : item));
    changed = true;
  }
  for (const key of ["highlights", "levels"]) {
    const config = settings.quietTranscript?.[key];
    if (!record(config)) continue;
    for (const [old, current] of TOOLS) {
      if (!Object.hasOwn(config, old)) continue;
      config[current] ??= config[old];
      delete config[old];
      changed = true;
    }
  }
  if (changed) {
    replace(path, `${JSON.stringify(settings, null, 2)}\n`);
    console.log(`${dryRun ? "Would update" : "Updated"} ${path}`);
  }
};

for (const dir of new Set([piDir, ...Array.from(projects, path => join(path, ".pi"))])) {
  migrateSettings(join(dir, "settings.json"));
  const from = join(dir, "agents");
  const to = join(dir, "subagents");
  if (onDisk(from) && move(from, to)) console.log(`${dryRun ? "Would move" : "Moved"} ${from} → ${to}`);
}

const sessions = join(piDir, "sessions");
const skip = path =>
  [...excluded].some(file => file === path || path === `${file.slice(0, -6)}.agents` || path === `${file.slice(0, -6)}.subagents`);
const walk = function* (dir, directories) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (skip(path)) continue;
    if (item.isDirectory()) {
      yield* walk(path, directories);
      if (directories && path.endsWith(".agents")) yield path;
    } else if (!directories && item.isFile() && path.endsWith(".jsonl")) yield path;
  }
};
const renameDetails = details => {
  if (!record(details) || !Object.hasOwn(details, "agentPath")) return details;
  const { agentPath, subagentPath = agentPath, ...rest } = details;
  return { ...rest, subagentPath };
};

const folders = existsSync(sessions) ? [...walk(sessions, true)] : [];
const plannedMoves = new Set();
for (const from of folders) {
  if (move(from, `${from.slice(0, -".agents".length)}.subagents`)) plannedMoves.add(from);
}

const migrateEntry = entry => {
  if (!record(entry)) return entry;
  const customType = TYPES.get(entry.customType) ?? entry.customType;
  let next = entry;
  if (customType !== entry.customType) {
    next = { ...entry, customType };
    if (Object.hasOwn(entry, "details")) next.details = renameDetails(entry.details);
    if (Object.hasOwn(entry, "data")) next.data = renameDetails(entry.data);
  }
  if (typeof entry.content === "string") {
    const content =
      customType === "subagents-complete"
        ? entry.content.replace(/^Agent (done|failed): /, "Subagent $1: ")
        : customType === "subagents-question"
          ? entry.content.replace(/\bAnswer using agent_reply\.(?=\s*$)/, "Answer using subagent_reply.")
          : entry.content;
    if (content !== entry.content) next = { ...next, content };
  }
  if (entry.type === "session" && typeof entry.parentSession === "string") {
    const path = entry.parentSession.split(sep);
    const renamed = path.map((component, index) =>
      index < path.length - 1 && component.endsWith(".agents") ? `${component.slice(0, -".agents".length)}.subagents` : component,
    );
    const candidate = renamed.join(sep);
    const parentSession =
      !existsSync(entry.parentSession) && existsSync(candidate)
        ? candidate
        : path.map((component, index) => (plannedMoves.has(path.slice(0, index + 1).join(sep)) ? renamed[index] : component)).join(sep);
    if (parentSession !== entry.parentSession) next = { ...next, parentSession };
  }
  const message = entry.message;
  if (!record(message)) return next;
  if (message.role === "toolResult" && TOOLS.has(message.toolName)) {
    next = { ...next, message: { ...message, toolName: TOOLS.get(message.toolName) } };
  }
  if (Array.isArray(message.content) && message.content.some(part => part?.type === "toolCall" && TOOLS.has(part.name))) {
    const content = message.content.map(part => {
      if (part?.type !== "toolCall" || !TOOLS.has(part.name)) return part;
      const renamed = { ...part, name: TOOLS.get(part.name) };
      if (part.name === "agent" && record(part.arguments) && Object.hasOwn(part.arguments, "agent")) {
        const { agent, definition = agent, ...rest } = part.arguments;
        renamed.arguments = { ...rest, definition };
      }
      return renamed;
    });
    next = { ...next, message: { ...(next.message ?? message), content } };
  }
  return next;
};

let files = 0;
let entries = 0;
if (existsSync(sessions)) {
  for (const file of walk(sessions, false)) {
    let changed = 0;
    const lines = readFileSync(file, "utf8")
      .split("\n")
      .map(line => {
        if (!line.includes("agent")) return line;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          return line;
        }
        const next = migrateEntry(entry);
        if (next === entry) return line;
        changed++;
        return JSON.stringify(next);
      });
    if (changed) {
      replace(file, lines.join("\n"), true);
      files++;
      entries += changed;
    }
  }
}
console.log(
  `${dryRun ? "Would migrate" : "Migrated"} ${plannedMoves.size} transcript folders and ${entries} entries in ${files} files under ${sessions}`,
);
