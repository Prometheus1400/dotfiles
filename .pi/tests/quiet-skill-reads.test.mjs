import assert from 'node:assert/strict';
import { test } from 'node:test';
import quietTranscript from '../agent/extensions/quiet-transcript.ts';
import { publishToolPresentation } from '../agent/extensions/quiet-transcript/api.ts';

const theme = { fg: (_role, text) => text, bold: text => text };

let fixtureId = 0;
function setup(quietTranscriptSettings, calls, publish = () => {}, thinking) {
  const handlers = new Map();
  const listeners = new Set();
  const events = {
    on: (_channel, handler) => { listeners.add(handler); return () => listeners.delete(handler); },
    emit: (_channel, payload) => { for (const handler of listeners) handler(payload); },
  };
  let resolveRenderer;
  let handler;
  let toolsExpanded = false;
  const notifications = [];
  const inputHandlers = new Set();
  let focused = true;
  const composer = { getText() {}, setText() {}, handleInput() {} };
  const tui = { requestRender() {}, hasOverlay: () => false, getFocusedComponent: () => focused ? composer : null };
  const ui = {
    theme,
    onTerminalInput: (fn) => { inputHandlers.add(fn); return () => inputHandlers.delete(fn); },
    setWidget: (_key, factory) => factory?.(tui),
    setHiddenThinkingLabel() {},
    getToolsExpanded: () => toolsExpanded,
    setToolsExpanded: (value) => { toolsExpanded = value; },
    notify: (...args) => notifications.push(args),
  };
  quietTranscript({
    events,
    getSettings: () => ({ quietTranscript: quietTranscriptSettings }),
    registerToolRenderer: resolver => { resolveRenderer = resolver; },
    registerCommand: (_name, command) => { handler = command.handler; },
    registerMessageRenderer() {}, registerEntryRenderer() {}, registerMarkdownTransformer() {},
    on: (event, handler) => handlers.set(event, handler),
  });
  publish(events);
  const content = calls.map((call) => ({ type: 'toolCall', id: `call-${++fixtureId}`, ...(typeof call === 'string'
    ? { name: 'read', arguments: { path: call } } : call) }));
  const sessionManager = { getBranch: () => [{ type: 'message', message: {
    role: 'assistant', content: thinking ? [{ type: 'thinking', thinking }, ...content] : content,
  } }] };
  handlers.get('session_start')({}, { mode: 'rpc', hasUI: false, sessionManager });
  const native = {};
  return {
    native: resolveRenderer(content[0].name, () => native) === native,
    command: (args = '') => handler(args, { hasUI: true, ui }),
    toggleExpanded: () => ui.setToolsExpanded(!toolsExpanded),
    startTui: () => handlers.get('session_start')({}, { mode: 'tui', hasUI: true, ui, sessionManager }),
    stopTui: () => handlers.get('session_shutdown')(),
    setFocused: (value) => { focused = value; },
    sendKey: (data) => [...inputHandlers].some((fn) => fn(data)?.consume),
    notifications,
    render(expanded = toolsExpanded, failed = false) {
      return content.flatMap(({ id, name, arguments: args, output = 'File preview', details, isError, isPartial = false }, i) => {
        const renderer = resolveRenderer(name, () => native);
        if (renderer === native) return [];
        const context = { toolCallId: id, args, cwd: '/project', expanded, outputPad: 1,
          isPartial, isError: isError ?? (failed && i === 0), invalidate() {}, keyText: () => '' };
        renderer.renderResult({ content: [{ type: 'text', text: output }], details }, {}, theme, context);
        return [renderer.renderCall(args, theme, context)];
      }).flatMap(row => row.render(100)).join('\n');
    },
  };
}

test('skill reads get their own label and keep normal read previews and failures', () => {
  const h = setup({ skillReads: true }, ['.agents/skills/rex/SKILL.md', 'README.md']);
  assert.match(h.render(false), /skill: rex.*\bread\b/);
  assert.match(h.render(true, true), /skill: rex/);
  assert.match(h.render(true, true), /failed/);
  assert.match(h.render(true), /File preview/);
  assert.match(h.render(true), /read +README\.md/);
});

test('grouped summaries show skill names and the option respects read visibility', () => {
  const paths = ['/skills/rex/SKILL.md', '/skills/plans/SKILL.md', 'notes/NOT-SKILL.md'];
  const h = setup({ skillReads: true, collapsedView: 'grouped' }, paths);
  assert.match(h.render(false), /skill 2.*rex, plans/);
  assert.match(h.render(false), /read 1.*NOT-SKILL\.md/);
  assert.match(setup({ skillReads: true, collapsedView: 'grouped' }, paths.slice(0, 1)).render(false), /skill: rex/);
  assert.doesNotMatch(setup({}, paths).render(false), /\bskill\b/);
  assert.equal(setup({ skillReads: true, levels: { read: 'hidden' } }, paths).render(false), '');
  assert.equal(setup({ skillReads: true, levels: { read: 'native' } }, paths).native, true);
});

test('an extension can present an exact tool name without replacing transcript folding', () => {
  const calls = [
    { name: 'mcp__sample__check', arguments: { suite: 'unit' } },
    { name: 'mcp__sample__other', arguments: {} },
  ];
  const publish = (events) => {
    publishToolPresentation(events, calls[0].name, {
      label: '\x1b[31mChecks\x1b[0m', icon: '✓', color: 'success', summarize: ({ suite }, cwd) => `${suite}\n${cwd}`,
    });
    publishToolPresentation(events, calls[0].name, { label: 'Duplicate' });
  };
  const h = setup({ collapsedView: 'grouped' }, calls, publish);
  assert.match(h.render(false), /✓ Checks 1.*unit \/project/);
  assert.match(h.render(false), /\bmcp 1\b/);
  assert.doesNotMatch(h.render(false), /Duplicate|File preview|\x1b\[31m/);
  assert.match(h.render(true), /Checks +unit \/project/);
  assert.match(h.render(true), /File preview/);

  for (const level of ['native', 'hidden']) {
    const h = setup({ levels: { [calls[0].name]: level } }, calls.slice(0, 1), publish);
    assert.equal(h.native, level === 'native');
    assert.equal(h.render(false), '');
  }
});

test('a throwing summary falls back to the built-in detail', () => {
  const h = setup({ collapsedView: 'grouped' }, ['README.md'], (events) => {
    publishToolPresentation(events, 'read', { label: 'File', summarize() { throw new Error('fixture'); } });
  });
  assert.match(h.render(false), /File 1.*README\.md/);
});

const fixture = (name, args, output, rest = {}) => ({ name, arguments: args, output, ...rest });

test('Highlights keeps chronological folded runs around bounded failure and agent previews', async () => {
  const error = Array.from({ length: 14 }, (_, i) => `FAILURE-${i + 1}!`).join('\n');
  const h = setup({ collapsedView: 'grouped' }, [
    fixture('read', { path: 'before.ts' }, 'FIRST-READ-BODY'),
    fixture('bash', { command: 'check-all' }, error, { isError: true }),
    fixture('web_search', { query: 'reference' }, 'SEARCH-BODY'),
    fixture('agent', { label: 'Review checks' }, 'AGENT-BODY'),
    fixture('read', { path: 'after.ts' }, 'SECOND-READ-BODY'),
  ], (events) => publishToolPresentation(events, 'agent', { highlight: true }));
  assert.doesNotMatch(h.render(), /FAILURE-|AGENT-BODY|READ-BODY|SEARCH-BODY/);
  await h.command(); // Collapsed → Highlights.
  const highlights = h.render();
  assert.match(highlights, /before\.ts[\s\S]*FAILURE-14![\s\S]*reference[\s\S]*AGENT-BODY[\s\S]*after\.ts/);
  assert.match(highlights, /8 earlier lines/);
  assert.doesNotMatch(highlights, /FAILURE-8!|READ-BODY|SEARCH-BODY/);
  h.toggleExpanded(); // A native expansion still opens all.
  assert.match(h.render(), /FIRST-READ-BODY[\s\S]*SEARCH-BODY[\s\S]*SECOND-READ-BODY/);
  h.toggleExpanded();
  assert.equal(h.render(), highlights);
  await h.command(); // Highlights → Expanded.
  assert.match(h.render(), /SEARCH-BODY/);
  await h.command(); // Expanded → Collapsed.
  assert.doesNotMatch(h.render(), /FAILURE-|AGENT-BODY|READ-BODY|SEARCH-BODY/);
  await h.command('unknown');
  assert.deepEqual(h.notifications.at(-1), ['Usage: /tool-view [collapsed|highlights|expanded]', 'warning']);
});

test('user overrides take precedence on successes, but not over failures or hidden/native levels', async () => {
  const h = setup({
    highlights: { agent: false, read: true, bash: false, suppressed: true, delegated: true },
    levels: { suppressed: 'hidden', delegated: 'native' },
  }, [
    fixture('agent', { label: 'Review checks' }, 'AGENT-BODY'),
    fixture('read', { path: 'selected.ts' }, 'SELECTED-BODY'),
    fixture('bash', { command: 'check-all' }, 'FAILURE-BODY', { isError: true }),
    fixture('suppressed', {}, 'HIDDEN-BODY', { isError: true }),
    fixture('delegated', {}, 'NATIVE-BODY', { isError: true }),
  ], (events) => publishToolPresentation(events, 'agent', { highlight: true }));
  await h.command('highlights');
  const out = h.render();
  assert.match(out, /SELECTED-BODY[\s\S]*FAILURE-BODY/);
  assert.doesNotMatch(out, /AGENT-BODY|HIDDEN-BODY|NATIVE-BODY|suppressed|delegated/);
});

test('Highlights shows completed question receipts without opening choices or pending results', async () => {
  const h = setup({ highlights: { example: true } }, [
    fixture('ask_user_question', { questions: [{ header: 'Settings', question: 'Where to save?', options: [{ label: 'Session only' }] }] }, '', {
      details: { answers: [{ questionIndex: 0, answer: 'Project' }] },
    }),
    fixture('example', {}, 'PENDING-BODY', { isPartial: true }),
  ]);
  await h.command('highlights');
  assert.match(h.render(), /Settings +✓ Project/);
  assert.doesNotMatch(h.render(), /Session only|PENDING-BODY/);
});

test('thinking stays folded above a highlighted call', async () => {
  const h = setup({}, [fixture('bash', { command: 'check-all' }, 'FAILURE-BODY', { isError: true })],
    undefined, 'Hidden thinking text');
  await h.command('highlights');
  assert.match(h.render(), /▸ .*thinking 1[\s\S]*▾ .*bash[\s\S]*FAILURE-BODY/);
  assert.doesNotMatch(h.render(), /Hidden thinking text/);
});

test('Ctrl+O cycles all three states only from the composer and is removed on shutdown', () => {
  const h = setup({}, [
    fixture('read', { path: 'example.ts' }, 'READ-BODY'),
    fixture('bash', { command: 'check-all' }, 'FAILURE-BODY', { isError: true }),
  ]);
  const ctrlO = '\x0f';
  h.startTui();
  h.startTui(); // Restarting must replace the listener.
  try {
    h.setFocused(false);
    assert.equal(h.sendKey(ctrlO), false);
    assert.doesNotMatch(h.render(), /READ-BODY|FAILURE-BODY/);
    h.setFocused(true);
    assert.equal(h.sendKey('o'), false);
    assert.equal(h.sendKey(ctrlO), true);
    assert.match(h.render(), /FAILURE-BODY/);
    assert.doesNotMatch(h.render(), /READ-BODY/);
    assert.equal(h.sendKey(ctrlO), true);
    assert.match(h.render(), /READ-BODY/);
    assert.equal(h.sendKey(ctrlO), true);
    assert.doesNotMatch(h.render(), /READ-BODY|FAILURE-BODY/);
  } finally {
    h.stopTui();
  }
  assert.equal(h.sendKey(ctrlO), false);
});
