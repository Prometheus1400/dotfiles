import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InteractiveMode, UserMessageComponent, getMarkdownTheme, initTheme } from '@earendil-works/pi-coding-agent';
import { Container, Text, resetCapabilitiesCache, setCapabilities, stripTerminalSequences } from '@earendil-works/pi-tui';
import { mountTranscriptImages } from '../agent/extensions/image-chips/transcript.ts';
import { registerTranscriptDecoration } from '../agent/extensions/native-transcript/insertion.ts';
import { mountTranscriptStamps } from '../agent/extensions/transcript-stamp/layout.ts';

const noop = () => {};
const rows = (component) => component.render(48).map(stripTerminalSequences);
const image = Object.freeze({ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8VkAAAAASUVORK5CYII=' });
const imageOnly = Object.freeze({ role: 'user', timestamp: 1234, content: Object.freeze([image]) });
const paint = () => ({ fg: (_color, text) => text });

function makeChat(getShowImages = () => false) {
  const history = [];
  const markdownContexts = [];
  const chat = Object.assign(Object.create(InteractiveMode.prototype), {
    isInitialized: true,
    chatContainer: new Container(),
    runtimeHost: { session: { settingsManager: {
      getOutputPad: () => 1,
      getShowImages,
      getImageWidthCells: () => 32,
      getNotices: () => ({}),
    } } },
    editor: { addToHistory: (text) => history.push(text) },
    footer: { invalidate: noop },
    pendingTools: new Map(),
    programStatus: { handleEvent: noop },
    ui: { requestRender: noop },
    updatePendingMessagesDisplay: noop,
    getMarkdownThemeWithSettings: getMarkdownTheme,
    getMarkdownTransformers: () => [(markdown, ctx) => { markdownContexts.push(ctx); return markdown; }],
  });
  return { chat, history, markdownContexts };
}

test('independently loaded adapters share ordered display and post-insertion phases', async (t) => {
  initTheme('dark', false);
  const original = InteractiveMode.prototype.addMessageToChat;
  const { registerTranscriptDecoration: registerAgain } = await import('../agent/extensions/native-transcript/insertion.ts?independent-entry');
  const { chat, history } = makeChat();
  const message = Object.freeze({ role: 'user', timestamp: 1234, content: 'Original' });
  const phases = [];
  const removeZ = registerAgain('z', ({ message: source, displayMessage }) => {
    assert.equal(source, message);
    assert.equal(displayMessage.content, 'Display');
    phases.push('z prepare');
    return { afterInsert(nativeRows) {
      assert.equal(nativeRows.length, 1);
      assert.ok(nativeRows[0] instanceof UserMessageComponent);
      phases.push('z after');
      return new Text('Z');
    } };
  });
  t.after(removeZ);
  const shared = InteractiveMode.prototype.addMessageToChat;
  const removeA = registerTranscriptDecoration('a', ({ displayMessage }) => {
    phases.push('a prepare');
    return { displayMessage: { ...displayMessage, content: 'Display' }, afterInsert() {
      phases.push('a after');
      return new Text('A');
    } };
  });
  t.after(removeA);
  assert.notEqual(shared, original);
  assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
  chat.addMessageToChat(message, { populateHistory: true });
  assert.deepEqual(phases, ['a prepare', 'z prepare', 'a after', 'z after']);
  assert.deepEqual(history, ['Display']);
  assert.match(rows(chat.chatContainer.children[0]).join('\n'), /Display/);
  assert.deepEqual(chat.chatContainer.children.slice(1).map((row) => rows(row).join('').trim()), ['A', 'Z']);
  assert.equal(message.content, 'Original');
  removeZ();
  assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
  removeA();
  assert.equal(InteractiveMode.prototype.addMessageToChat, original);
});

test('a failing decorator does not prevent native insertion or other decorations', (t) => {
  initTheme('dark', false);
  const fail = () => { throw new Error('decoration failed'); };
  t.after(registerTranscriptDecoration('a', fail));
  t.after(registerTranscriptDecoration('b', () => ({ afterInsert: fail })));
  t.after(registerTranscriptDecoration('c', () => ({ afterInsert: () => new Text('Companion') })));
  const { chat } = makeChat();
  const message = { role: 'user', timestamp: 1234, content: 'Original' };
  chat.addMessageToChat(message);
  const [native, companion] = chat.chatContainer.children;
  assert.ok(native instanceof UserMessageComponent);
  assert.match(rows(native).join('\n'), /Original/);
  assert.match(rows(companion).join('\n'), /Companion/);
  chat.getUserMessageText = () => { throw new Error('native failed'); };
  assert.throws(() => chat.addMessageToChat(message), /native failed/);
});

for (const first of ['images', 'stamps']) {
  test(`native image and stamp decorators work alone after unloading ${first} first`, (t) => {
    initTheme('dark', false);
    const original = InteractiveMode.prototype.addMessageToChat;
    const mount = {
      images: () => mountTranscriptImages(paint),
      stamps: () => mountTranscriptStamps(paint, String),
    };
    const offFirst = mount[first]();
    t.after(offFirst);
    const shared = InteractiveMode.prototype.addMessageToChat;
    const offSecond = mount[first === 'images' ? 'stamps' : 'images']();
    t.after(offSecond);
    assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
    const { chat } = makeChat();
    chat.addMessageToChat(imageOnly);
    const [native, preview] = chat.chatContainer.children;
    assert.ok(native instanceof UserMessageComponent);
    const stamped = rows(native);
    assert.match(stamped.join('\n'), /\[Image 1\]/);
    assert.match(stamped.at(-1), /1234 $/);
    assert.deepEqual(rows(preview), []);

    chat.chatContainer.clear();
    offFirst();
    assert.equal(InteractiveMode.prototype.addMessageToChat, shared);
    chat.addMessageToChat(imageOnly);
    assert.equal(chat.chatContainer.children.length, first === 'images' ? 0 : 2);
    assert.doesNotMatch(rows(chat.chatContainer).join('\n'), /1234/);
    chat.addMessageToChat({ role: 'user', content: 'Plain text', timestamp: 1234 });
    assert.equal(rows(chat.chatContainer).join('\n').includes('1234'), first === 'images');
    offSecond();
    assert.equal(InteractiveMode.prototype.addMessageToChat, original);
  });
}

test('live and replayed user attachments render previews with nonduplicated fallbacks', async (t) => {
  initTheme('dark', false);
  t.after(resetCapabilitiesCache);
  setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: true });
  let showImages = true;
  const { chat, history, markdownContexts } = makeChat(() => showImages);
  const message = Object.freeze({ role: 'user', timestamp: 1234, content: Object.freeze([
    Object.freeze({ type: 'text', text: 'Look at [Image 1]' }), image, image,
  ]) });
  const entry = { type: 'message', id: 'user-id', timestamp: '2026-01-01T00:00:00.000Z', message };
  const remove = mountTranscriptImages(paint);
  t.after(remove);
  await chat.handleEvent({ type: 'message_start', message });
  const [liveMessage, livePreview] = chat.chatContainer.children;
  assert.match(rows(liveMessage).join('\n'), /Look at \[Image 1\]/);
  assert.equal(markdownContexts.at(-1).messageId, undefined);
  assert.equal(livePreview.render(48).filter((row) => row.startsWith('\x1b_G')).length, 2);

  remove();
  const removeReloaded = mountTranscriptImages(() => undefined);
  t.after(removeReloaded);
  chat.chatContainer.clear();
  chat.renderSessionEntries([entry], { populateHistory: true });
  const [replayedMessage, replayedPreview] = chat.chatContainer.children;
  assert.deepEqual(rows(replayedMessage), rows(liveMessage));
  assert.equal(markdownContexts.at(-1).messageId, entry.id);
  assert.equal(markdownContexts.at(-1).timestamp, entry.timestamp);
  assert.deepEqual(history, ['Look at [Image 1]']);
  assert.equal(replayedPreview.render(48).filter((row) => row.startsWith('\x1b_G')).length, 2);

  setCapabilities({ images: null, trueColor: true, hyperlinks: true });
  replayedPreview.invalidate();
  assert.deepEqual(rows(replayedPreview), [' [Image 2]']);
  showImages = false;
  assert.deepEqual(rows(replayedPreview), [' [Image 2]']);
  assert.equal(message.content[2], image);
});
