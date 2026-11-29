import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { CombinedAutocompleteProvider, stripTerminalSequences } from '@earendil-works/pi-tui';
import sessionPrs from '../agent/extensions/session-prs/index.ts';

const url = 'https://github.com/acme/repo/pull/42';
const receipt = { type: 'custom', customType: 'session-prs.receipt.v1', data: { url } };

async function until(predicate) {
  const stop = Date.now() + 3000;
  while (!predicate() && Date.now() < stop) await setTimeout(10);
  assert.ok(predicate());
}

test('/prs completes subcommands through Pi’s slash-command menu', async () => {
  const commands = [];
  sessionPrs({ on() {}, registerCommand: (name, options) => commands.push({ name, ...options }) });
  const provider = new CombinedAutocompleteProvider(commands, process.cwd());
  const suggest = line => provider.getSuggestions([line], 0, line.length, { signal: new AbortController().signal });
  assert.match((await suggest('/prs')).items[0].description, /\[refresh\|clear\]/);
  assert.deepEqual((await suggest('/prs ')).items.map(item => item.value), ['refresh', 'clear']);
  const { items, prefix } = await suggest('/prs  cl');
  assert.deepEqual(items.map(item => item.value), ['clear']);
  assert.equal(provider.applyCompletion(['/prs  cl'], 0, 8, items[0], prefix).lines[0].trimEnd(), '/prs clear');
  assert.equal(await suggest('/prs nope'), null);
});

test('PR commands refresh or dismiss the active branch, while TUI polls open PRs', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const cwd = mkdtempSync(join(tmpdir(), 'prs-ux-'));
  const path = process.env.PATH;
  writeFileSync(join(cwd, 'gh'), '#!/bin/sh\nprintf "view\\n" >> calls\nexec /bin/cat metadata.json\n', { mode: 0o755 });
  const metadata = (state, conclusion) => writeFileSync(join(cwd, 'metadata.json'), JSON.stringify({
    url, state, statusCheckRollup: [{ conclusion }],
  }));
  const calls = () => readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').length;
  metadata('OPEN', '');
  process.env.PATH = `${cwd}:${path}`;

  const handlers = {}, notices = [];
  let branch = [receipt], command, widget;
  const context = { cwd, mode: 'tui', hasUI: true, sessionManager: { getBranch: () => branch }, ui: {
    setWidget(_key, factory) {
      widget?.dispose();
      widget = factory?.({ requestRender() {} }, { fg: (_color, text) => text });
    },
    notify: (text, level) => notices.push([text, level]),
  } };
  const row = () => stripTerminalSequences(widget?.render(80)[0] ?? '');
  sessionPrs({ on: (name, handler) => { handlers[name] = handler; },
    registerCommand: (name, options) => { assert.equal(name, 'prs'); command = options; },
    appendEntry: (customType, data) => branch.push({ type: 'custom', customType, data }),
  });
  await handlers.session_start({}, context);
  try {
    await command.handler('', context);
    assert.match(row(), /open · CI pending/);
    assert.equal(calls(), 1); // Startup and manual refresh share an in-flight lookup.
    assert.deepEqual(notices.at(-1), ['Refreshed 1 PR', 'info']);

    metadata('OPEN', 'FAILURE');
    t.mock.timers.tick(60_000);
    await until(() => row().includes('CI failed'));
    assert.equal(calls(), 2);

    metadata('MERGED', 'SUCCESS');
    await command.handler('refresh', context);
    assert.match(row(), /merged · CI passed/);
    assert.equal(calls(), 3);
    t.mock.timers.tick(60_000);
    await command.handler('refresh', context); // Terminal PRs refresh only when explicitly requested.
    assert.equal(calls(), 4);

    const pending = command.handler('refresh', context);
    await command.handler('clear', context);
    await pending;
    assert.equal(widget, undefined);
    assert.deepEqual(notices.at(-1), ['Cleared PRs from this session branch', 'info']);
    handlers.session_tree();
    assert.equal(widget, undefined);
    await command.handler('refresh', context);
    assert.deepEqual(notices.at(-1), ['No PRs tracked on this session branch', 'info']);

    const clearedBranch = branch;
    branch = [receipt];
    handlers.session_tree();
    assert.match(row(), /repo#42/);
    branch = [...clearedBranch, receipt];
    handlers.session_tree();
    assert.match(row(), /repo#42/); // A new receipt can bring back a dismissed PR.
    branch = clearedBranch;
    handlers.session_tree();
    assert.equal(widget, undefined);
  } finally {
    await handlers.session_shutdown();
    process.env.PATH = path;
    rmSync(cwd, { recursive: true, force: true });
  }
});
