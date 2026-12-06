import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { InteractiveMode, UserMessageComponent, getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, Text, resetCapabilitiesCache, setCapabilities, stripTerminalSequences } from "@earendil-works/pi-tui";
import { linksSettings } from "../agent/extensions/links/config.ts";
import { registerChips } from "../agent/extensions/links/previews.ts";
import { defaults } from "../agent/extensions/lib/settings.ts";
import { mountTranscriptImages } from "../agent/extensions/image-chips/transcript.ts";
import { registerTranscriptDecoration } from "../agent/extensions/native-transcript/insertion.ts";

const noop = () => {};
const rows = component => component.render(48).map(stripTerminalSequences);
const image = Object.freeze({
  type: "image",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8VkAAAAASUVORK5CYII=",
});
const paint = () => ({ fg: (_color, text) => text });

function makeChat(getShowImages = () => false) {
  const history = [];
  const markdownContexts = [];
  const chat = Object.assign(Object.create(InteractiveMode.prototype), {
    isInitialized: true,
    chatContainer: new Container(),
    runtimeHost: {
      session: {
        settingsManager: {
          getOutputPad: () => 1,
          getShowImages,
          getImageWidthCells: () => 32,
          getNotices: () => ({}),
          getShowCacheMissNotices: () => false,
        },
      },
    },
    editor: { addToHistory: text => history.push(text) },
    footer: { invalidate: noop },
    pendingTools: new Map(),
    programStatus: { handleEvent: noop },
    ui: { requestRender: noop },
    updatePendingMessagesDisplay: noop,
    getMarkdownThemeWithSettings: getMarkdownTheme,
    getMarkdownTransformers: () => [
      (markdown, ctx) => {
        markdownContexts.push(ctx);
        return markdown;
      },
    ],
  });
  return { chat, history, markdownContexts };
}

test("independently loaded adapters share ordered display and post-insertion phases", async t => {
  initTheme("dark", false);
  const original = InteractiveMode.prototype.addMessageToChat;
  const { registerTranscriptDecoration: registerAgain } =
    await import("../agent/extensions/native-transcript/insertion.ts?independent-entry");
  const { chat, history } = makeChat();
  const message = Object.freeze({ role: "user", timestamp: 1234, content: "Original" });
  const phases = [];
  const removeZ = registerAgain("z", ({ message: source, displayMessage }) => {
    assert.equal(source, message);
    assert.equal(displayMessage.content, "Display");
    phases.push("z prepare");
    return {
      afterInsert(nativeRows) {
        assert.equal(nativeRows.length, 1);
        assert.ok(nativeRows[0] instanceof UserMessageComponent);
        phases.push("z after");
        return new Text("Z");
      },
    };
  });
  t.after(removeZ);
  const shared = InteractiveMode.prototype.addMessageToChat;
  const removeA = registerTranscriptDecoration("a", ({ displayMessage }) => {
    phases.push("a prepare");
    return {
      displayMessage: { ...displayMessage, content: "Display" },
      afterInsert() {
        phases.push("a after");
        return new Text("A");
      },
    };
  });
  t.after(removeA);
  assert.notEqual(shared, original);
  assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
  chat.addMessageToChat(message, { populateHistory: true });
  assert.deepEqual(phases, ["a prepare", "z prepare", "a after", "z after"]);
  assert.deepEqual(history, ["Display"]);
  assert.match(rows(chat.chatContainer.children[0]).join("\n"), /Display/);
  assert.deepEqual(
    chat.chatContainer.children.slice(1).map(row => rows(row).join("").trim()),
    ["A", "Z"],
  );
  assert.equal(message.content, "Original");
  removeZ();
  assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
  removeA();
  assert.equal(InteractiveMode.prototype.addMessageToChat, original);
});

test("a failing decorator does not prevent native insertion or other decorations", t => {
  initTheme("dark", false);
  const fail = () => {
    throw new Error("decoration failed");
  };
  t.after(registerTranscriptDecoration("a", fail));
  t.after(registerTranscriptDecoration("b", () => ({ afterInsert: fail })));
  t.after(registerTranscriptDecoration("c", () => ({ afterInsert: () => new Text("Companion") })));
  const { chat } = makeChat();
  const message = { role: "user", timestamp: 1234, content: "Original" };
  chat.addMessageToChat(message);
  const [native, companion] = chat.chatContainer.children;
  assert.ok(native instanceof UserMessageComponent);
  assert.match(rows(native).join("\n"), /Original/);
  assert.match(rows(companion).join("\n"), /Companion/);
  chat.getUserMessageText = () => {
    throw new Error("native failed");
  };
  assert.throws(() => chat.addMessageToChat(message), /native failed/);
});

test("an uncached Google Doc does not delay input and updates mounted transcript rows", async t => {
  initTheme("dark", false);
  const dir = mkdtempSync(join(tmpdir(), "links-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cachePath = join(dir, "titles.json");
  const handlers = new Map();
  const { promise, resolve } = Promise.withResolvers();
  const call = t.mock.fn(() => promise);
  const close = t.mock.fn();
  const transforms = [];
  registerChips(
    {
      on: (event, handler) => handlers.set(event, handler),
      registerMarkdownTransformer: (transform, { messageTypes }) => {
        transforms.push((text, ctx) => (messageTypes.includes(ctx.messageType) ? transform(text, ctx) : text));
      },
    },
    () => ({ ...defaults(linksSettings), driveServer: ["drive-mcp"] }),
    { cachePath, openServer: async () => ({ call, close }) },
  );
  t.after(() => handlers.get("session_shutdown")());

  const url = "https://docs.google.com/document/d/example/edit?tab=t.0";
  const message = Object.freeze({ role: "user", timestamp: 1234, content: url });
  const renderText = row => row.render(100).map(stripTerminalSequences).join("\n");
  const input = handlers.get("input");
  assert.equal(input({ text: url }, { mode: "tui" }), undefined);
  input({ text: url }, { mode: "tui" });

  const insert = () => {
    const { chat, history } = makeChat();
    chat.getMarkdownTransformers = () => transforms;
    chat.ui.requestRender = t.mock.fn();
    chat.addMessageToChat(message, { populateHistory: true });
    assert.deepEqual(history, [url]);
    return { chat, row: chat.chatContainer.children[0] };
  };
  const { chat, row } = insert();
  const detached = insert();
  assert.ok(renderText(row).includes(url));
  assert.ok(renderText(detached.row).includes(url));
  detached.chat.chatContainer.clear();
  await setImmediate();
  assert.equal(call.mock.callCount(), 1);
  assert.deepEqual(call.mock.calls[0].arguments.slice(0, 2), ["get_file", { fileId: "example" }]);

  resolve(JSON.stringify({ name: "Design notes" }));
  await setImmediate();
  assert.equal(chat.ui.requestRender.mock.callCount(), 1);
  assert.equal(detached.chat.ui.requestRender.mock.callCount(), 0);
  assert.match(renderText(row), /\u{f0219} Doc · Design notes/u);
  assert.ok(row.render(100).join("\n").includes(`\x1b]8;;${url}`));
  assert.equal(message.content, url);
  assert.deepEqual(JSON.parse(readFileSync(cachePath, "utf8")), { example: "Design notes" });
  assert.match(renderText(insert().row), /\u{f0219} Doc · Design notes/u);
});

test("a PR chip renders immediately and adds only the title when the lookup resolves", async t => {
  initTheme("dark", false);
  const dir = mkdtempSync(join(tmpdir(), "pr-chips-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const handlers = new Map();
  const transforms = [];
  const { promise, resolve } = Promise.withResolvers();
  const lookupPr = t.mock.fn(() => promise);
  const openServer = t.mock.fn();
  registerChips(
    {
      on: (event, handler) => handlers.set(event, handler),
      registerMarkdownTransformer: (transform, { messageTypes }) => {
        transforms.push((text, ctx) => (messageTypes.includes(ctx.messageType) ? transform(text, ctx) : text));
      },
    },
    () => defaults(linksSettings),
    { cachePath: join(dir, "titles.json"), lookupPr, openServer },
  );
  t.after(() => handlers.get("session_shutdown")());
  const target = "https://github.com/example/repo/pull/42";
  const url = `${target}/files#diff-123`;
  const slack = "https://example.slack.com/archives/C12345678/p1712345678901234";
  const text = `${url} ${slack}`;
  const message = Object.freeze({ role: "user", timestamp: 1234, content: text });
  const input = handlers.get("input");
  assert.equal(input({ text }, { mode: "tui", cwd: dir }), undefined);
  input({ text: target }, { mode: "tui", cwd: dir });

  const { chat, history } = makeChat();
  chat.getMarkdownTransformers = () => transforms;
  chat.ui.requestRender = t.mock.fn();
  chat.addMessageToChat(message, { populateHistory: true });
  const [row] = chat.chatContainer.children;
  const render = width => row.render(width).map(stripTerminalSequences).join("\n");
  assert.match(render(100), /PR · example\/repo#42/);
  assert.match(render(28), /Slack · Channel message/);
  assert.doesNotMatch(render(100), /Add unit tests/);
  assert.deepEqual(history, [text]);
  await setImmediate();
  assert.equal(lookupPr.mock.callCount(), 1);
  assert.deepEqual(lookupPr.mock.calls[0].arguments, [target, dir]);
  assert.equal(openServer.mock.callCount(), 0);
  resolve(JSON.stringify({ url: target, title: "Add unit tests", state: "MERGED" }));
  await setImmediate();
  assert.equal(chat.ui.requestRender.mock.callCount(), 1);
  assert.match(render(100), /PR · example\/repo#42 · Add unit tests/);
  assert.doesNotMatch(render(100), /merged/i);
  assert.ok(row.render(100).join("\n").includes(`\x1b]8;;${url}`));
  assert.equal(message.content, text);
});

test("live and replayed user attachments render previews with nonduplicated fallbacks", async t => {
  initTheme("dark", false);
  t.after(resetCapabilitiesCache);
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
  let showImages = true;
  const { chat, history, markdownContexts } = makeChat(() => showImages);
  const message = Object.freeze({
    role: "user",
    timestamp: 1234,
    content: Object.freeze([Object.freeze({ type: "text", text: "Look at [Image 1]" }), image, image]),
  });
  const entry = { type: "message", id: "user-id", timestamp: "2026-01-01T00:00:00.000Z", message };
  const remove = mountTranscriptImages(paint);
  t.after(remove);
  await chat.handleEvent({ type: "message_start", message });
  const [liveMessage, livePreview] = chat.chatContainer.children;
  assert.match(rows(liveMessage).join("\n"), /Look at \[Image 1\]/);
  assert.equal(markdownContexts.at(-1).messageId, undefined);
  assert.equal(livePreview.render(48).filter(row => row.startsWith("\x1b_G")).length, 2);

  remove();
  const removeReloaded = mountTranscriptImages(() => undefined);
  t.after(removeReloaded);
  chat.chatContainer.clear();
  chat.renderSessionEntries([entry], { populateHistory: true });
  const [replayedMessage, replayedPreview] = chat.chatContainer.children;
  assert.deepEqual(rows(replayedMessage), rows(liveMessage));
  assert.equal(markdownContexts.at(-1).messageId, entry.id);
  assert.equal(markdownContexts.at(-1).timestamp, entry.timestamp);
  assert.deepEqual(history, ["Look at [Image 1]"]);
  assert.equal(replayedPreview.render(48).filter(row => row.startsWith("\x1b_G")).length, 2);

  setCapabilities({ images: null, trueColor: true, hyperlinks: true });
  replayedPreview.invalidate();
  assert.deepEqual(rows(replayedPreview), [" [Image 2]"]);
  showImages = false;
  assert.deepEqual(rows(replayedPreview), [" [Image 2]"]);
  assert.equal(message.content[2], image);
});
