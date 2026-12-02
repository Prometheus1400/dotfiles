import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import sessionFiles from "../agent/extensions/session-files/index.ts";
import { createJournal } from "../agent/extensions/session-files/journal.ts";

const setup = async (t, settings = {}) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-rewind-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const events = new Map(),
    tools = new Map(),
    dialogs = [],
    notices = [];
  let command, choose;
  sessionFiles({
    getSettings: () => settings,
    on: (name, handler) => events.set(name, handler),
    registerTool: tool => tools.set(tool.name, tool),
    registerCommand: (name, options) => {
      if (name === "rewind") command = options.handler;
    },
  });
  const ctx = {
    cwd,
    hasUI: true,
    isIdle: () => true,
    sessionManager: { getBranch: () => [], getSessionFile: () => undefined },
    ui: {
      select: async (title, options) => {
        dialogs.push({ title, options });
        return choose(title, options);
      },
      notify: message => notices.push(message),
    },
  };
  const path = file => join(cwd, file);
  const call = (tool, args) => tools.get(tool).execute("id", args, undefined, undefined, ctx);
  const emit = (event, info) => events.get(event)(info, ctx);
  emit("session_start", { reason: "startup" });
  return {
    ctx,
    dialogs,
    notices,
    path,
    emit,
    prompt: text => emit("message_start", { message: { role: "user", content: [{ type: "text", text }] } }),
    external: (file, contents) => writeFile(path(file), contents),
    read: file => readFile(path(file), "utf8"),
    write: (path, content) => call("write", { path, content }),
    edit: (path, oldText, newText) => call("edit", { path, edits: [{ oldText, newText }] }),
    run: (prompt, apply = true) => {
      choose = (title, options) =>
        title.startsWith("Rewind to before…")
          ? title.includes("Rewind blocked")
            ? undefined
            : options.find(option => option.includes(`· ${prompt} ·`))
          : apply
            ? "Rewind files only"
            : "Cancel";
      return command("", ctx);
    },
  };
};

test("rewinds to a delivered prompt, then lets you rewind the remaining history", async t => {
  const h = await setup(t);
  const original = Buffer.from([0xef, 0xbb, 0xbf, 0x41, 0x0d, 0x0a, 0xff]);
  await h.external("existing", original);
  await chmod(h.path("existing"), 0o751);
  h.prompt("first");
  await h.write("existing", "intermediate value");
  h.prompt("second");
  await h.edit("existing", "intermediate value", "Z");
  await h.write("new/created", "new");
  h.prompt("no writes yet");
  await h.run("second", false);
  assert.deepEqual(h.dialogs[0].options, ["#1 · first · 2 files", "#2 · second · 2 files"]);
  assert.match(h.dialogs[1].title, /Rewind to before #2 · second\?/);
  assert.match(h.dialogs[1].title, /Restore · existing\nRemove · new\/created/);
  assert.equal(await h.read("existing"), "Z");
  await h.run("second");
  assert.equal(await h.read("existing"), "intermediate value");
  await assert.rejects(h.read("new/created"), { code: "ENOENT" });
  assert.ok((await stat(h.path("new"))).isDirectory());
  await h.run("first");
  assert.deepEqual(h.dialogs.at(-2).options, ["#1 · first · 1 file"]);
  assert.deepEqual(await readFile(h.path("existing")), original);
  assert.equal((await stat(h.path("existing"))).mode & 0o777, 0o751);
  await h.run("first");
  assert.equal(h.notices.at(-1), "No prompts to rewind in this session");
});

test("preflights all paths and blocks a change made after the last Pi write", async t => {
  const h = await setup(t);
  await h.external("untouched", "manual");
  h.prompt("create files");
  await h.write("safe", "new");
  await h.write("conflict", "agent");
  await h.external("conflict", "manual");
  await h.run("create files");
  assert.match(h.dialogs.at(-1).title, /Rewind blocked · conflict changed/);
  assert.equal(await h.read("safe"), "new");
  assert.equal(await h.read("conflict"), "manual");
  assert.equal(await h.read("untouched"), "manual");
  await h.external("conflict", "agent");
  await h.run("create files");
  await assert.rejects(h.read("safe"), { code: "ENOENT" });
});

test("does not rewind across a gap between Pi writes, but can rewind the newer prompt", async t => {
  const h = await setup(t);
  await h.external("main", "A");
  h.prompt("first");
  await h.write("side", "keep");
  await h.edit("main", "A", "B");
  await h.external("main", "X");
  h.prompt("second");
  await h.edit("main", "X", "C");
  await h.run("first");
  assert.match(h.dialogs.at(-1).title, /main changed between Pi writes/);
  assert.equal(await h.read("side"), "keep");
  assert.equal(await h.read("main"), "C");
  await h.run("second");
  assert.equal(await h.read("main"), "X");
  await h.run("first");
  assert.match(h.dialogs.at(-1).title, /main changed or cannot be restored/);
  assert.equal(await h.read("side"), "keep");
});

test("captures queued same-file writes in order and ignores failed and net-zero edits", async t => {
  const h = await setup(t);
  await h.external("main", "A");
  h.prompt("same file");
  await Promise.all([h.write("main", "B"), h.edit("main", "B", "C")]);
  await assert.rejects(h.edit("main", "not found", "D"));
  await h.write("main", "C");
  await h.run("same file");
  assert.equal(await h.read("main"), "A");
  h.prompt("net zero");
  await h.write("main", "B");
  await h.write("main", "A");
  await h.run("net zero");
  assert.equal(h.notices.at(-1), "No prompts to rewind in this session");
});

test("coalesces different spellings of the same file on case-insensitive filesystems", async t => {
  const h = await setup(t);
  await h.external("Main", "A");
  if (!(await stat(h.path("main")).catch(() => null))) return t.skip("case-sensitive filesystem");
  h.prompt("mixed case paths");
  await h.write("Main", "B");
  await h.edit("main", "B", "C");
  await h.run("mixed case paths");
  assert.deepEqual(h.dialogs[0].options, ["#1 · mixed case paths · 1 file"]);
  assert.equal(await h.read("Main"), "A");
});

test("requires idle and clears the journal on branch and session changes", async t => {
  const h = await setup(t);
  h.prompt("old branch");
  await h.write("branch-file", "branch");
  h.ctx.isIdle = () => false;
  await h.run("old branch");
  assert.match(h.notices.at(-1), /when the agent is idle/);
  h.ctx.isIdle = () => true;
  h.emit("session_tree", { oldLeafId: "old", newLeafId: "new" });
  await h.run("old branch");
  assert.match(h.notices.at(-1), /switching conversation branches/);
  h.prompt("new branch");
  await h.write("fresh", "new");
  h.emit("session_shutdown", { reason: "resume" });
  h.emit("session_start", { reason: "resume" });
  await h.run("new branch");
  assert.equal(h.notices.at(-1), "No prompts to rewind in this session");
  assert.equal(await h.read("branch-file"), "branch");
  assert.equal(await h.read("fresh"), "new");
});

test("an untrackable write runs normally but invalidates older history", async t => {
  const h = await setup(t);
  await h.external("target", "original");
  await symlink("target", h.path("link"));
  h.prompt("regular write");
  await h.write("regular", "new");
  h.prompt("symlink write");
  await h.write("link", "replacement");
  assert.equal(await h.read("target"), "replacement");
  await h.run("regular write");
  assert.match(h.notices.at(-1), /Rewind history was cleared: could not track .*link/);
  assert.equal(await h.read("regular"), "new");
});

test("rewind.enabled false registers neither the command nor the tool overrides", () => {
  const events = new Map();
  const tools = [];
  const commands = [];
  sessionFiles({
    getSettings: () => ({ rewind: { enabled: false }, changedFiles: { enabled: false } }),
    on: (name, handler) => events.set(name, handler),
    registerTool: tool => tools.push(tool.name),
    registerCommand: name => commands.push(name),
  });
  assert.deepEqual(commands, []);
  assert.deepEqual(tools, []);
  assert.deepEqual([...events.keys()], ["session_start"]);
});

test("rewinds Codemode writes, visible history and model context together in Pi", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-rewind-codemode-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const settingsManager = SettingsManager.inMemory({ defaultTools: ["edit", "write", "codemode"] });
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    settingsManager,
    extensionFactories: [sessionFiles, createCodemodeExtension({ mode: "only", models: false })],
  });
  await resourceLoader.reload();
  const modelRuntime = await ModelRuntime.create({
    authPath: join(cwd, "auth.json"),
    modelsPath: null,
    modelsStorePath: join(cwd, "models-store.json"),
    refreshOnCreate: false,
  });
  await modelRuntime.setRuntimeApiKey("openai", "not-a-real-key");
  const model = modelRuntime.getModels("openai")[0];
  assert.ok(model);
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    settingsManager,
    resourceLoader,
    modelRuntime,
    sessionManager: SessionManager.create(cwd, join(cwd, "sessions")),
    model,
  });
  t.after(() => session.dispose());
  const notices = [],
    dialogs = [];
  let selectedId = 2,
    editor,
    navigations = 0,
    allowNavigation = true;
  await session.bindExtensions({
    uiContext: {
      select: async (title, options) => {
        dialogs.push({ title, options });
        if (title.includes("Rewind blocked")) return undefined;
        return title.startsWith("Rewind to before…") ? options.find(option => option.startsWith(`#${selectedId} ·`)) : options[0];
      },
      notify: message => notices.push(message),
    },
    commandContextActions: {
      navigateTree: async (id, options) => {
        assert.equal(options.summarize, false);
        navigations++;
        if (!allowNavigation) return { cancelled: true };
        const result = await session.navigateTree(id, options);
        editor = result.editorText;
        return result;
      },
    },
  });
  let calls = 0,
    writeNext = false;
  const code = `await tools.write({path:'new',content:'created'});
await tools.edit({path:'main',edits:[{oldText:'original',newText:'changed'}]});
throw new Error('deliberate script failure');`;
  session.agent.streamFunction = model => {
    const stream = createAssistantMessageEventStream();
    const useTool = calls++ === 1 || writeNext;
    writeNext = false;
    const response = {
      role: "assistant",
      timestamp: Date.now(),
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      content: useTool ? [{ type: "toolCall", id: "codemode1", name: "codemode", arguments: { code } }] : [{ type: "text", text: "Done" }],
      stopReason: useTool ? "toolUse" : "stop",
    };
    stream.push({ type: "done", reason: response.stopReason, message: response });
    return stream;
  };
  await writeFile(join(cwd, "main"), "original");
  await session.prompt("Same prompt text");
  const earlier = [...session.messages];
  await session.prompt("Same prompt text");
  await session.prompt("Later prompt without writes");
  assert.equal(await readFile(join(cwd, "main"), "utf8"), "changed");
  const result = session.messages.find(message => message.role === "toolResult" && message.toolName === "codemode");
  assert.match(result.content.map(item => item.text).join("\n"), /deliberate script failure/);
  const conversation = [...session.messages];
  const oldLeaf = session.sessionManager.getLeafId();
  await writeFile(join(cwd, "main"), "manual");
  await session.prompt("/rewind");
  assert.match(dialogs.at(-1).title, /Rewind blocked · main changed/);
  assert.equal(navigations, 0);
  assert.deepEqual(session.messages, conversation);
  assert.equal(await readFile(join(cwd, "new"), "utf8"), "created");

  await writeFile(join(cwd, "main"), "changed");
  await session.prompt("/rewind");
  assert.equal(dialogs.at(-1).options[0], "Rewind files + chat");
  assert.equal(notices.at(-1), "Rewound 2 files + chat");
  assert.equal(editor, "Same prompt text");
  assert.equal(await readFile(join(cwd, "main"), "utf8"), "original");
  await assert.rejects(readFile(join(cwd, "new")), { code: "ENOENT" });
  assert.deepEqual(session.messages, earlier);
  assert.ok(session.sessionManager.getEntry(oldLeaf));
  const reloaded = SessionManager.open(session.sessionManager.getSessionFile());
  assert.deepEqual(reloaded.buildSessionContext().messages, earlier);

  selectedId = 1;
  allowNavigation = false;
  await session.prompt("/rewind");
  assert.equal(notices.at(-1), "Chat rewind did not complete");
  assert.deepEqual(session.messages, earlier);
  allowNavigation = true;
  await session.prompt("/rewind");
  assert.equal(notices.at(-1), "Chat rewound");
  assert.deepEqual(
    session.messages.filter(message => message.role !== "system"),
    [],
  );

  writeNext = true;
  await session.prompt("Try another write");
  const retryConversation = [...session.messages];
  selectedId = 4;
  allowNavigation = false;
  await session.prompt("/rewind");
  assert.equal(notices.at(-1), "Rewound 2 files · chat unchanged; try this prompt again");
  assert.equal(await readFile(join(cwd, "main"), "utf8"), "original");
  assert.deepEqual(session.messages, retryConversation);
  allowNavigation = true;
  await session.prompt("/rewind");
  assert.equal(notices.at(-1), "Chat rewound");
  assert.equal(editor, "Try another write");
});

test("prunes whole checkpoints at memory, write and prompt limits", () => {
  const file = (before, after) => ({
    path: "file",
    before: { bytes: Buffer.from(before), hash: before, mode: 0o644 },
    after: { hash: after, mode: 0o644 },
  });
  for (const limits of [
    { bytes: 2, writes: 10, prompts: 10 },
    { bytes: 10, writes: 2, prompts: 10 },
    { bytes: 10, writes: 10, prompts: 1 },
  ]) {
    const journal = createJournal(limits);
    journal.bookmark("older", { role: "user", content: "older", timestamp: 0 });
    journal.record(file("a", "b"));
    journal.record(file("b", "c"));
    journal.bookmark("newer", { role: "user", content: "newer", timestamp: 1 });
    journal.record(file("c", "d"));
    const [choice] = journal.choices();
    assert.equal(journal.choices().length, 1);
    assert.equal(choice.bookmark.label, "newer");
    assert.equal(choice.files[0].before.hash, "c");
    assert.match(journal.notice, /memory limit/);
    journal.commit(choice);
    assert.deepEqual(journal.choices()[0].files, []);
    journal.forget(choice.bookmark);
    assert.deepEqual(journal.choices(), []);
  }
});
