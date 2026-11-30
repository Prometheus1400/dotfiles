import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssistantMessageComponent, InteractiveMode, getMarkdownTheme, initTheme } from '@earendil-works/pi-coding-agent';
import { Container, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { mountTranscriptStamps, withStamp } from '../agent/extensions/transcript-stamp/layout.ts';
import stamp from '../agent/extensions/transcript-timestamps.ts';

test('stamps use existing space, preserve terminal escapes and fall back to one row', () => {
  const styled = text => `\x1b[90m${text}\x1b[39m`;
  const zone = '\x1b]133;B\x07';
  const user = [zone + '\x1b[44m' + ' '.repeat(20) + '\x1b[49m'];
  const [row] = withStamp(user, 20, 1, '13:00:00', styled, true);
  assert.equal(row, zone + '\x1b[44m' + ' '.repeat(11) + styled('13:00:00') + ' \x1b[49m');
  assert.equal(visibleWidth(row), 20);
  assert.equal(withStamp(user, 7, 1, '13:00:00', styled, true), user);
  const full = [' 表示 👩‍💻 hello world '];
  assert.deepEqual(withStamp(full, 22, 1, '13:00:00', styled, false).map(stripTerminalSequences), [full[0], '             13:00:00']);
});

test('real Pi message components render compact stamps and restore their original behavior on unload', () => {
  initTheme('dark', false);
  const render = InteractiveMode.prototype.addMessageToChat;
  const unmount = mountTranscriptStamps(() => ({ fg: (_color, text) => text }),
    (timestamp, _width, assistant) => `${timestamp}${assistant ? ' · 0.50s' : ''}`);
  const chat = {
    chatContainer: new Container(),
    getUserMessageText: message => message.content,
    getMarkdownThemeWithSettings: getMarkdownTheme,
    getMarkdownTransformers: () => [],
  };
  const userMessage = { role: 'user', timestamp: 1234, content: 'Hello' };
  const assistantMessage = { role: 'assistant', timestamp: 5678, content: [{ type: 'text', text: 'Hi' }], stopReason: 'stop' };
  try {
    InteractiveMode.prototype.addMessageToChat.call(chat, userMessage);
    InteractiveMode.prototype.addMessageToChat.call(chat, assistantMessage);
    const [user, assistant] = chat.chatContainer.children;
    const rows = component => component.render(40).map(stripTerminalSequences);
    assert.equal(rows(user).length, 3);
    assert.match(rows(user).at(-1), /^ +1234 $/);
    assert.equal(rows(assistant).length, 2);
    assert.match(rows(assistant).at(-1), /^ Hi +5678 · 0\.50s $/);
    const streaming = new AssistantMessageComponent();
    streaming.updateContent(assistantMessage, true);
    assert.doesNotMatch(rows(streaming).join('\n'), /5678/);
    streaming.updateContent(assistantMessage, false);
    assert.match(rows(streaming).at(-1), /5678 · 0\.50s/);
  } finally {
    unmount();
  }
  assert.equal(InteractiveMode.prototype.addMessageToChat, render);
  assert.doesNotMatch(chat.chatContainer.children[0].render(40).join('\n'), /1234/);
});

test('/stamp controls clock and latency independently and saves both settings', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-stamp-'));
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousDir;
    rmSync(dir, { recursive: true, force: true });
  });
  const config = join(dir, 'transcript-timestamps.json');
  writeFileSync(config, JSON.stringify({ showLatency: true }));
  initTheme('dark', false);
  const handlers = {}, notices = [];
  let command;
  const timestamp = Date.UTC(2026, 0, 1);
  stamp({ on: (name, fn) => { handlers[name] = fn; }, registerCommand: (_name, options) => { command = options; } });
  const ctx = {
    mode: 'tui',
    sessionManager: { getBranch: () => [{ type: 'custom', customType: 'local-transcript-timestamp', data: { timestamp, latencyMs: 500 } }] },
    ui: { theme: { fg: (_color, text) => text }, notify: text => notices.push(text) },
  };
  t.after(() => handlers.session_shutdown());
  // Pi can populate the transcript before session_start after a reload.
  const chat = {
    chatContainer: new Container(),
    getUserMessageText: message => message.content,
    getMarkdownThemeWithSettings: getMarkdownTheme,
    getMarkdownTransformers: () => [],
  };
  InteractiveMode.prototype.addMessageToChat.call(chat, { role: 'user', timestamp, content: 'Hello' });
  const reply = new AssistantMessageComponent({ role: 'assistant', timestamp, content: [{ type: 'text', text: 'Hi' }] });
  handlers.session_start({ reason: 'reload' }, ctx);
  const lastRow = (component = reply) => stripTerminalSequences(component.render(40).at(-1)).trimEnd();
  assert.match(lastRow(chat.chatContainer.children[0]), /\d\d:\d\d:\d\d$/);
  await command.handler('', ctx);
  assert.match(notices.at(-1), /Timestamps on · response latency on/);
  assert.match(lastRow(), /\d\d:\d\d:\d\d · 0\.50s$/);
  await command.handler('timestamps off', ctx);
  assert.match(lastRow(), /Hi +0\.50s$/);
  await command.handler('latency off', ctx);
  assert.equal(lastRow(), ' Hi');
  await command.handler('timestamps on', ctx);
  assert.match(lastRow(), /\d\d:\d\d:\d\d$/);
  assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), { showTimestamps: true, showLatency: false });
});
