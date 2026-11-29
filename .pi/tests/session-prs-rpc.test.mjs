import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const url = 'https://github.com/acme/example/pull/9';
function client(args, env) {
  const p = spawn('pi', ['--mode', 'rpc', '--offline', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let events = [], waiters = [], stderr = '';
  p.stderr.on('data', b => stderr += b);
  createInterface({ input: p.stdout }).on('line', line => {
    let event; try { event = JSON.parse(line); } catch { return; }
    events.push(event);
    if (event.type === 'extension_ui_request' && event.method === 'select') send({ type: 'extension_ui_response', id: event.id, value: 'Cancel' });
    for (const wake of waiters.splice(0)) wake();
  });
  function send(obj) { p.stdin.write(JSON.stringify(obj) + '\n'); }
  async function waitFor(test) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const found = events.find(test); if (found) return found;
      await new Promise(resolve => { const t = setTimeout(resolve, 100); waiters.push(() => { clearTimeout(t); resolve(); }); });
    }
    throw Error(`Timed out waiting for Pi event; stderr=${stderr}; events=${JSON.stringify(events.slice(-10))}`);
  }
  async function bash(id, command, excludeFromContext = false) {
    send({ type: 'bash', id, command, excludeFromContext });
    return waitFor(e => e.type === 'response' && e.id === id);
  }
  async function close() {
    p.stdin.end();
    if (p.exitCode === null) await new Promise((resolve, reject) => { p.once('exit', resolve); setTimeout(() => { p.kill(); reject(Error('Pi did not exit')); }, 15000).unref(); });
    assert.equal(p.exitCode, 0, stderr);
  }
  return { bash, waitFor, close, events };
}

test('full-config Pi !/!!, guard, session persistence and resume', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-pr-rpc-'));
  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\nif [ "$2" = create ]; then echo '${url}'; elif [ "$2" = comment ]; then echo 'https://github.com/acme/external/pull/10#issuecomment-99'; elif [ "$2" = view ]; then echo '{"url":"${url}","title":"RPC title","state":"OPEN","isDraft":false,"statusCheckRollup":[]}'; fi\n`, { mode: 0o755 });
    const session = join(dir, 'session.jsonl');
    writeFileSync(session, [
      { type: 'session', version: 3, id: '00000000-0000-4000-8000-000000000001', timestamp: new Date().toISOString(), cwd: dir },
      { type: 'message', id: '00000001', parentId: null, timestamp: new Date().toISOString(), message: { role: 'user', content: 'fixture', timestamp: Date.now() } },
    ].map(x => JSON.stringify(x)).join('\n') + '\n');
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
    const p = client(['--session', session], env);
    const result = await p.bash('create', 'true && url=$(gh pr create --fill) && printf "%s" "$url" && false');
    assert.equal(result.data.exitCode, 1); assert.equal(result.data.output, url);
    await p.waitFor(e => e.type === 'entry_appended' && e.entry.customType === 'session-prs.receipt.v1');
    const widget = await p.waitFor(e => e.type === 'extension_ui_request' && e.widgetKey === 'session-prs' && e.widgetLines?.[0]?.includes('RPC title'));
    assert.match(widget.widgetLines[0], /^PR · \x1b\]8;;https:\/\/github.com\/acme\/example\/pull\/9\x1b\\acme\/example#9 ↗/);
    await p.bash('create-private', 'gh pr create --fill', true);
    await p.waitFor(() => p.events.filter(e => e.type === 'entry_appended' && e.entry.customType === 'session-prs.receipt.v1').length === 2);
    await p.bash('external', 'gh pr comment 10 -R acme/external --body hello', true);
    await p.waitFor(e => e.type === 'entry_appended' && e.entry.data?.url === 'https://github.com/acme/external/pull/10');
    const blocked = await p.bash('guard', 'false && rm -rf /', true);
    assert.equal(blocked.data.cancelled, true);
    await p.bash('skip', 'false && gh pr create --fill', true);
    await p.close();
    const entries = readFileSync(session, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
    assert.equal(entries.filter(e => e.customType === 'session-prs.receipt.v1').length, 3);
    const resumed = client(['--session', session], env);
    const restored = await resumed.waitFor(e => e.type === 'extension_ui_request' && e.widgetKey === 'session-prs' && e.widgetLines?.length === 2);
    assert.match(restored.widgetLines[0], /acme\/external#10/);
    assert.match(restored.widgetLines[1], /acme\/example#9/);
    await resumed.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
