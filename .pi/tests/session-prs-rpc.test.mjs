import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const url = 'https://github.com/acme/example/pull/9';
const { shellCommandPrefix } = JSON.parse(readFileSync(new URL('../agent/settings.json', import.meta.url), 'utf8'));
const extension = new URL('../agent/extensions/session-prs/', import.meta.url);
const guard = fileURLToPath(new URL('../agent/extensions/shell-guard/index.ts', import.meta.url));
const receiptType = 'session-prs.receipt.v1';

function client(args, env, cwd) {
  const p = spawn('pi', ['--mode', 'rpc', '--offline', ...args], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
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
      if (p.exitCode !== null || p.signalCode !== null) break;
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
    if (p.exitCode === null && p.signalCode === null) await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { p.kill(); reject(Error('Pi did not exit')); }, 15000).unref();
      p.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    assert.equal(p.exitCode, 0, stderr);
  }
  return { bash, waitFor, close, events };
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-pr-rpc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const agent = join(dir, 'agent config');
  const install = join(agent, "extension's [copy]");
  const project = join(dir, 'project');
  mkdirSync(join(project, '.pi'), { recursive: true });
  cpSync(extension, install, { recursive: true });
  const settings = settings => writeFileSync(join(agent, 'settings.json'), JSON.stringify({
    defaultProjectTrust: 'always',
    enableInstallTelemetry: false,
    shellCommandPrefix,
    extensions: [install, guard],
    ...settings,
  }));
  settings();
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/bin/sh\nif [ "$2" = create ]; then echo '${url}'; elif [ "$2" = comment ]; then echo 'https://github.com/acme/external/pull/10#issuecomment-99'; elif [ "$2" = view ]; then echo '{"url":"${url}","title":"RPC title","state":"OPEN","isDraft":false,"statusCheckRollup":[]}'; fi\n`, { mode: 0o755 });
  const env = {
    ...process.env,
    HOME: dir, TMPDIR: dir, PI_CODING_AGENT_DIR: agent, PI_CODING_AGENT_SESSION_DIR: undefined,
    PI_SESSION_PRS_DIR: undefined, PI_SESSION_PRS_BIN: undefined, PI_SESSION_PRS_PID: undefined,
    PATH: `${dir}:${process.env.PATH}`,
  };
  return { dir, install, project, settings, gh, start: (...args) => client(args, env, project) };
}

test('Pi !/!! use the installed prefix after shell guard, and receipts persist and resume', { timeout: 60000 }, async t => {
  const { dir, project, settings, start } = fixture(t);
  settings({ shellCommandPrefix: `export SESSION_PRS_TEST_PREFIX=loaded\n${shellCommandPrefix}` });
  const session = join(dir, 'session.jsonl');
  writeFileSync(session, [
    { type: 'session', version: 3, id: '00000000-0000-4000-8000-000000000001', timestamp: new Date().toISOString(), cwd: project },
    { type: 'message', id: '00000001', parentId: null, timestamp: new Date().toISOString(), message: { role: 'user', content: 'fixture', timestamp: Date.now() } },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
  const p = start('--session', session);
  try {
    const result = await p.bash('create', '[ "$SESSION_PRS_TEST_PREFIX" = loaded ] && url=$(gh pr create --fill) && printf "%s" "$url" && false');
    assert.equal(result.data.exitCode, 1); assert.equal(result.data.output, url);
    await p.waitFor(e => e.type === 'entry_appended' && e.entry.customType === receiptType);
    const widget = await p.waitFor(e => e.type === 'extension_ui_request' && e.widgetKey === 'session-prs' && e.widgetLines?.[0]?.includes('RPC title'));
    assert.match(widget.widgetLines[0], /^PR · \x1b\]8;;https:\/\/github.com\/acme\/example\/pull\/9\x1b\\acme\/example#9 ↗/);
    await p.bash('create-private', 'gh pr create --fill', true);
    await p.waitFor(() => p.events.filter(e => e.type === 'entry_appended' && e.entry.customType === receiptType).length === 2);
    await p.bash('external', 'gh pr comment 10 -R acme/external --body hello', true);
    await p.waitFor(e => e.type === 'entry_appended' && e.entry.data?.url === 'https://github.com/acme/external/pull/10');
    const blocked = await p.bash('guard', 'gh pr create --fill && false && rm -rf /', true);
    assert.equal(blocked.data.cancelled, true);
    await p.bash('skip', 'false && gh pr create --fill', true);
  } finally { await p.close(); }
  const entries = readFileSync(session, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  assert.equal(entries.filter(e => e.customType === receiptType).length, 3);
  const resumed = start('--session', session);
  try {
    const restored = await resumed.waitFor(e => e.type === 'extension_ui_request' && e.widgetKey === 'session-prs' && e.widgetLines?.length === 2);
    assert.match(restored.widgetLines[0], /acme\/external#10/);
    assert.match(restored.widgetLines[1], /acme\/example#9/);
  } finally { await resumed.close(); }
});

test('activation falls through when overridden, the file is absent, or the extension is not loaded', { timeout: 60000 }, async t => {
  const { install, project, settings, gh, start } = fixture(t);
  const projectSettings = join(project, '.pi', 'settings.json');
  const command = 'printf "status=%s\\n" "$?"; command -v gh; gh pr create --fill';
  async function checkFallback(expected) {
    const p = start('--no-session');
    try {
      const response = await p.bash('fallback', command, true);
      assert.equal(response.data.exitCode, 0);
      assert.equal(response.data.output.trimEnd(), `${expected}${gh}\n${url}`);
    } finally { await p.close(); }
    assert.ok(!p.events.some(e => e.type === 'entry_appended' && e.entry.customType === receiptType));
  }
  writeFileSync(projectSettings, JSON.stringify({ shellCommandPrefix: 'printf "project\\n"' }));
  await checkFallback('project\nstatus=0\n');
  rmSync(projectSettings);
  rmSync(join(install, 'activate.sh'));
  await checkFallback('status=0\n');
  settings({ extensions: [] });
  await checkFallback('status=0\n');
});
