import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { createCallRenderer } from '../agent/extensions/quiet-transcript/call-renderer.ts';
import { createCallStore } from '../agent/extensions/quiet-transcript/call-store.ts';
import { readConfig, toolLevel, type ToolView } from '../agent/extensions/quiet-transcript/config.ts';

const th = {
  fg: (_role: string, text: string) => text,
  bold: (text: string) => text,
  colors: {
    userMessageBg: { kind: 'indexed', index: 0 },
    toolDiffAdded: { kind: 'indexed', index: 2 },
    toolDiffRemoved: { kind: 'indexed', index: 1 },
  },
  getColorMode: () => '256color',
} as Theme;
const keyText = () => 'Ctrl+O';
const layout = { th, pad: '  ', width: 80, keyText };
const tool = (id: string, name: string) => ({ type: 'toolCall', id, name });
const observation = (toolCallId: string, args: Readonly<Record<string, unknown>>) => ({
  toolCallId, args, cwd: '/project', executionStarted: false,
  isPartial: false, isError: false, durationMs: undefined,
});
const result = (text: string) => ({ content: [{ type: 'text', text }], details: undefined });
const plain = (rows: readonly string[]) => rows.map(stripTerminalSequences).join('\n');

test('an inline-until-done preview splits live summaries and folds back when it finishes', () => {
  const config = readConfig({ levels: { example: 'inline-until-done' } });
  const store = createCallStore((name) => toolLevel(config, name), () => 0);
  const { drawCall } = createCallRenderer(config, store.view, new Map(), () => 0);
  const draw = (id: string, view: ToolView = 'collapsed') => plain(drawCall(id, layout, view));
  const response = {
    role: 'assistant', content: [tool('before', 'read'), tool('example', 'example'), tool('after', 'read')],
  };
  store.startRun();
  store.startMessage(response, false);
  store.observeRender('read', observation('before', { path: 'a.txt' }), result('FIRST BODY'));
  const inline = { ...observation('example', { summary: 'Example call' }), executionStarted: true };
  store.observeRender('example', { ...inline, isPartial: true }, result('PARTIAL BODY'));
  store.observeRender('read', observation('after', { path: 'b.txt' }), result('LAST BODY'));
  assert.match(draw('before'), /read/);
  assert.match(draw('example'), /PARTIAL BODY/);
  assert.match(draw('after'), /read/);

  store.observeRender('example', inline, result('FINAL BODY'));
  assert.match(draw('before'), /read 2.*example/);
  assert.equal(draw('example'), '');
  assert.equal(draw('after'), '');
  store.finishAssistant(response, false);
  store.settleRun();
  assert.match(draw('before', 'expanded'), /FIRST BODY[\s\S]*FINAL BODY[\s\S]*LAST BODY/);
});

test('persistent write previews keep their own block, line caps, and the configured key hint', () => {
  const config = readConfig({ writeLines: 1, levels: { write: 'persistent' } });
  const store = createCallStore((name) => toolLevel(config, name));
  const { drawCall } = createCallRenderer(config, store.view, new Map());
  store.restoreBranch([{ type: 'message', message: { role: 'assistant', content: [tool('pin', 'write')] } }]);
  store.observeRender('write', observation('pin', { path: 'story.txt', content: 'first\nsecond\nthird' }), result('Success'));
  const collapsed = drawCall('pin', layout, 'collapsed');
  assert.match(plain(collapsed), /story\.txt +\+3[\s\S]*1 \+ first[\s\S]*\+2 more lines +Ctrl\+O/);
  assert.doesNotMatch(plain(collapsed), /second|third/);
  const expanded = drawCall('pin', { ...layout, width: 45 }, 'expanded');
  assert.match(plain(expanded), /first[\s\S]*second[\s\S]*third/);
  assert.ok(expanded.every((row) => visibleWidth(row) <= 45));
});
