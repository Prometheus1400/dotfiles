import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectEvents, parsePrTarget, summarize } from '../agent/extensions/session-prs/events.ts';
import extension from '../agent/extensions/session-prs/index.ts';

const url = 'https://github.com/acme/repo/pull/42';
const fail = [{ conclusion: 'FAILURE' }], pass = [{ conclusion: 'SUCCESS' }];

test('parsePrTarget', () => {
  assert.equal(parsePrTarget(`${url}/files?x=1`), url);
  assert.equal(parsePrTarget('acme/repo#42'), url);
  assert.equal(parsePrTarget('http://github.com/acme/repo/pull/42'), undefined);
  assert.equal(parsePrTarget('nope'), undefined);
});

test('detectEvents', () => {
  assert.deepEqual(detectEvents(undefined, { state: 'MERGED' }), ['merged']);
  assert.deepEqual(detectEvents(undefined, { state: 'CLOSED' }), ['closed']);
  assert.deepEqual(detectEvents(undefined, { state: 'OPEN', statusCheckRollup: fail }), []);
  assert.deepEqual(detectEvents({ state: 'OPEN', statusCheckRollup: pass }, { state: 'OPEN', statusCheckRollup: fail }), ['ci-failed']);
  assert.deepEqual(detectEvents({ state: 'OPEN', statusCheckRollup: fail }, { state: 'OPEN', statusCheckRollup: fail }), []);
  assert.deepEqual(detectEvents({ state: 'OPEN' }, { state: 'OPEN', reviewDecision: 'CHANGES_REQUESTED' }), ['changes-requested']);
  assert.match(summarize(url, { title: 'T', state: 'OPEN', statusCheckRollup: pass, reviewDecision: 'APPROVED' }), /acme\/repo#42 · open · CI passed · review: approved · T/);
});

const harness = (state) => {
  const dir = mkdtempSync(join(tmpdir(), 'prs-'));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\ncat "${join(dir, 'state.json')}"\n`, { mode: 0o755 });
  const setState = (s) => writeFileSync(join(dir, 'state.json'), JSON.stringify({ url, title: 'A title', isDraft: false, ...s }));
  setState(state);
  const oldPath = process.env.PATH; process.env.PATH = `${dir}:${oldPath}`;
  const handlers = {}, entries = [], messages = [], widgets = [];
  let tool;
  const pi = {
    on: (n, f) => { handlers[n] = f; }, registerCommand() {}, registerMessageRenderer() {},
    registerTool: t => { tool = t; },
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    sendMessage: (m, o) => messages.push({ m, o }),
  };
  const ctx = { cwd: dir, mode: 'rpc', hasUI: true, sessionManager: { getBranch: () => entries }, ui: { setWidget: (_k, w) => widgets.push(w) } };
  extension(pi);
  const done = () => { process.env.PATH = oldPath; rmSync(dir, { recursive: true, force: true }); };
  return { handlers, entries, messages, widgets, ctx, tool: () => tool, setState, done };
};
const tick = () => new Promise(r => setTimeout(r, 150));

test('track, refresh, untrack via tool', async () => {
  const h = harness({ state: 'OPEN', statusCheckRollup: pass });
  try {
    await h.handlers.session_start({}, h.ctx);
    const t = h.tool();
    await assert.rejects(t.execute('1', { action: 'track', url: 'bogus' }), /Expected a PR URL/);
    const tracked = await t.execute('1', { action: 'track', url: 'acme/repo#42' });
    assert.match(tracked.content[0].text, /Tracking acme\/repo#42 · open · CI passed/);
    assert.deepEqual(h.entries.map(e => e.customType), ['session-prs.track.v1']);
    h.setState({ state: 'OPEN', statusCheckRollup: fail });
    const refreshed = await t.execute('2', { action: 'refresh' });
    assert.match(refreshed.content[0].text, /CI failed/);
    assert.equal(h.messages.length, 0);
    const untracked = await t.execute('3', { action: 'untrack', url });
    assert.match(untracked.content[0].text, /Stopped tracking/);
    assert.match((await t.execute('4', { action: 'refresh' })).content[0].text, /No PRs tracked/);
  } finally { h.done(); }
});

test('merge nudge fires once and survives restore', async () => {
  const h = harness({ state: 'OPEN', statusCheckRollup: pass });
  try {
    await h.handlers.session_start({}, h.ctx);
    await h.tool().execute('1', { action: 'track', url });
    h.setState({ state: 'MERGED' });
    h.handlers.session_tree({}, h.ctx); await tick();
    h.handlers.session_tree({}, h.ctx); await tick();
    assert.equal(h.messages.length, 1);
    assert.equal(h.messages[0].m.customType, 'session-prs.status.v1');
    assert.match(h.messages[0].m.content, /merged.*untrack/);
    assert.equal(h.messages[0].o.deliverAs, 'nextTurn');
    // A persisted nudge suppresses repeats after reload.
    h.entries.push({ type: 'custom_message', customType: 'session-prs.status.v1', details: h.messages[0].m.details });
    const h2 = h; h2.messages.length = 0;
    await h.handlers.session_shutdown({}, h.ctx);
    await h.handlers.session_start({}, h.ctx); await tick();
    assert.equal(h.messages.length, 0);
  } finally { h.done(); }
});

test('gh pr create output starts tracking', async () => {
  const h = harness({ state: 'OPEN', statusCheckRollup: pass });
  try {
    await h.handlers.session_start({}, h.ctx);
    const result = { toolName: 'bash', isError: false, input: { command: 'gh pr create --fill' }, content: [{ type: 'text', text: `Creating...\n${url}\n` }] };
    await h.handlers.tool_result(result);
    assert.deepEqual(h.entries.map(e => e.data?.url), [url]);
    await h.handlers.tool_result(result);
    assert.equal(h.entries.length, 1);
    await h.handlers.tool_result({ ...result, input: { command: 'gh pr view' } });
    assert.equal(h.entries.length, 1);
  } finally { h.done(); }
});
