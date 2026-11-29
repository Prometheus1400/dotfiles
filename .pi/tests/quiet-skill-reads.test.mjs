import assert from 'node:assert/strict';
import { test } from 'node:test';
import quietTools from '../agent/extensions/quiet-tools.ts';

const theme = { fg: (_role, text) => text, bold: text => text };

function setup(quietToolsSettings, paths) {
  const handlers = new Map();
  let resolveRenderer;
  quietTools({
    getSettings: () => ({ quietTools: quietToolsSettings }),
    registerToolRenderer: resolver => { resolveRenderer = resolver; },
    registerMessageRenderer() {}, registerEntryRenderer() {}, registerMarkdownTransformer() {},
    on: (event, handler) => handlers.set(event, handler),
  });
  const content = paths.map((path, i) => ({ type: 'toolCall', name: 'read', id: `read-${i}`, arguments: { path } }));
  handlers.get('session_start')({}, {
    mode: 'rpc', hasUI: false,
    sessionManager: { getBranch: () => [{ type: 'message', message: { role: 'assistant', content } }] },
  });
  const native = {};
  const renderer = resolveRenderer('read', () => native);
  return {
    native: renderer === native,
    render(expanded, failed = false) {
      return content.flatMap(({ id, arguments: args }, i) => {
        const context = { toolCallId: id, args, cwd: '/project', expanded, outputPad: 1,
          isPartial: false, isError: failed && i === 0, invalidate() {} };
        renderer.renderResult({ content: [{ type: 'text', text: 'File preview' }] }, {}, theme, context);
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
