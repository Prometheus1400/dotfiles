import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import extension from '../agent/extensions/session-prs/index.ts';
const url = 'https://github.com/acme/external/pull/77';
const prefix = JSON.parse(readFileSync('.pi/agent/settings.json', 'utf8')).shellCommandPrefix;

test('confirmed modifications on an external PR, no-ops and ambiguous actions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pi-pr-mutations-')), bin = join(root, 'bin'), state = join(root, 'state.json');
  mkdirSync(bin);
  writeFileSync(state, JSON.stringify({ url, title: 'old', body: 'private original', state: 'OPEN', isDraft: false, statusCheckRollup: [] }));
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs=require('node:fs'), a=process.argv.slice(2), p=a.indexOf('pr'), action=a[p+1];
let s=JSON.parse(fs.readFileSync(process.env.TEST_STATE));
if (action==='view') { if (process.env.VIEW_FAIL==='1') process.exit(8); console.log(JSON.stringify(s)); process.exit(0); }
if (process.env.FAIL==='1') { console.error('failure'); process.exit(17); }
if (action==='edit') { for(let i=p+2;i<a.length;i++) { if(a[i]==='--title'||a[i]==='-t') s.title=a[++i]; else if(a[i].startsWith('--title=')) s.title=a[i].slice(8); else if(a[i]==='--body'||a[i]==='-b') s.body=a[++i]; } if(process.env.NOOP!=='1') fs.writeFileSync(process.env.TEST_STATE,JSON.stringify(s)); process.stdout.write('edit out\\n'); process.stderr.write('edit err\\n'); }
if (action==='merge') { if(process.env.NOOP!=='1') { s.state='MERGED'; fs.writeFileSync(process.env.TEST_STATE,JSON.stringify(s)); } process.stdout.write('merged\\n'); }
if (action==='comment') console.log(process.env.AMBIG==='1' ? 'done' : '${url}#issuecomment-123');
`, { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = `${bin}:${oldPath}`; process.env.TEST_STATE = state;
  const handlers = {}, entries = [], widgets = [];
  const pi = { on: (n, f) => { handlers[n] = f; }, registerCommand() {}, appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ctx = { cwd: root, hasUI: true, sessionManager: { getBranch: () => entries }, ui: { setWidget: (_k, v) => widgets.push(v) } };
  extension(pi);
  try {
    await handlers.session_start({}, ctx);
    const run = (cmd, extra = {}) => spawnSync('/bin/bash', ['-c', `${prefix}\n${cmd}`], { cwd: root, env: { ...process.env, ...extra }, encoding: 'utf8' });
    assert.equal(widgets.at(-1), undefined);
    let result = run("gh pr edit 77 --repo acme/external --title 'new'");
    assert.equal(result.status, 0); assert.equal(result.stdout, 'edit out\n'); assert.equal(result.stderr, 'edit err\n');
    handlers.tool_execution_end(); assert.equal(entries.length, 1); assert.deepEqual(entries[0].data, { url });
    assert.match(widgets.at(-1)[0], /acme\/external#77/);
    run("gh pr edit 77 -R acme/external --title 'new'");
    run("gh pr edit 77 --repo acme/external --title nope", { FAIL: '1' });
    run("gh pr edit 77 --repo acme/external --title nope", { VIEW_FAIL: '1' });
    run("gh pr edit 77 --title unknown-repo");
    run("gh pr edit 77 --repo acme/external --label unsupported");
    handlers.tool_execution_end(); assert.equal(entries.length, 1);
    run(`gh pr edit '${url}' --body 'private changed'`);
    handlers.tool_execution_end(); assert.equal(entries.length, 2);
    assert.equal(JSON.stringify(entries).includes('private'), false);
    run('gh pr comment 77 -R acme/external --body hello'); handlers.tool_execution_end(); assert.equal(entries.length, 3);
    run('gh pr comment 77 --edit-last --body hello');
    run('gh pr comment 77 --delete-last');
    run('gh pr comment 77 --body hello', { AMBIG: '1' });
    run('gh pr comment 77 --body hello', { FAIL: '1' });
    handlers.tool_execution_end(); assert.equal(entries.length, 3);
    run('gh pr merge 77 -R acme/external --auto --squash');
    // The fake auto merge changed state; reset it to establish the later verified transition.
    const s = JSON.parse(readFileSync(state)); s.state = 'OPEN'; writeFileSync(state, JSON.stringify(s));
    run('gh pr merge 77 --repo acme/external --squash'); handlers.tool_execution_end(); assert.equal(entries.length, 4);
    run('gh pr merge 77 --repo acme/external --squash'); handlers.tool_execution_end(); assert.equal(entries.length, 4);
    run("gh -R github.com/acme/external pr edit 77 -t 'host change'"); handlers.tool_execution_end(); assert.equal(entries.length, 5);
    run("gh pr edit 77 -R github.example/acme/external --title mismatch");
    run('gh pr view 77 -R acme/external');
    handlers.tool_execution_end(); assert.equal(entries.length, 5);
    assert.equal(widgets.at(-1).length, 1);
  } finally {
    await handlers.session_shutdown(); process.env.PATH = oldPath; delete process.env.TEST_STATE;
    rmSync(root, { recursive: true, force: true });
  }
});
