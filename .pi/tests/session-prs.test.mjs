import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getOsc8LinkAtColumn, stripTerminalSequences } from '@earendil-works/pi-tui';
import extension from '../agent/extensions/session-prs/index.ts';

const settings = JSON.parse(readFileSync(new URL('../agent/settings.json', import.meta.url), 'utf8'));
const url = 'https://github.com/acme/repo/pull/42';

test('real shell execution, receipts, restoration and non-mutations', async () => {
  const base = mkdtempSync(join(tmpdir(), 'pr-test-'));
  const bin = join(base, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nif [ "$IO" = 1 ]; then read -r data; printf 'out:%s:%s:%s\\n' "$data" "$PWD" "$3"; printf 'err:%s\\n' "$data" >&2; exit 23; fi\ncase "$1 $2" in\n 'pr create') if [ "$FAIL" = 1 ]; then echo failure >&2; exit 9; fi; printf '%s\\n' '${url}';;\n 'pr view') printf '%s\\n' '{"url":"${url}","title":"A title","state":"OPEN","isDraft":false,"statusCheckRollup":[{"status":"COMPLETED","conclusion":"SUCCESS"}]}';;\n *) echo passthrough;;\nesac\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\n[ "$1" = test ]\n', { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = `${bin}:${oldPath}`;
  const handlers = {}, entries = [], widgets = [];
  let redraws = 0;
  const pi = { on: (n, f) => { handlers[n] = f; }, registerCommand() {}, appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) };
  const ctx = { cwd: base, mode: 'tui', hasUI: true, sessionManager: { getBranch: () => entries }, ui: { setWidget: (_key, factory) => {
    widgets.at(-1)?.dispose();
    widgets.push(factory?.({ requestRender: () => redraws++ }, { fg: (_color, text) => text }));
  } } };
  const rows = (width = 80) => widgets.at(-1).render(width);
  extension(pi); await handlers.session_start({}, ctx);
  const run = (command, env = {}) => spawnSync('/bin/bash', ['-c', `${settings.shellCommandPrefix}\n${command}`], { env: { ...process.env, ...env }, encoding: 'utf8', cwd: base });
  const chain = run('npm test && url=$(gh pr create --fill) && printf "%s" "$url" && failing_post_step');
  assert.equal(chain.status, 127); assert.equal(chain.stdout, url);
  handlers.tool_execution_end();
  assert.equal(entries.length, 1); assert.equal(entries[0].data.url, url);
  assert.equal(stripTerminalSequences(rows()[0]), 'PR · acme/repo#42 ↗');
  assert.equal(getOsc8LinkAtColumn(rows()[0], 5), url);
  run('false && gh pr create --fill');
  run('gh pr view 42; gh pr list; gh pr create --help; gh pr create --dry-run');
  run('gh pr create --fill', { FAIL: '1' });
  const io = run("printf 'input\\n' | gh pr create --fill", { IO: '1' });
  assert.equal(io.status, 23); assert.equal(io.stdout, `out:input:${realpathSync(base)}:--fill\n`); assert.equal(io.stderr, 'err:input\n');
  const nested = run(`/bin/bash -c "$nested_command"; :`, {
    nested_command: `${settings.shellCommandPrefix}\nprintf '%s\\n' "\${PI_SESSION_PRS_DIR-unset}" "\${PI_SESSION_PRS_BIN-unset}" "\${PI_SESSION_PRS_PID-unset}"; command -v gh; gh pr create --fill`,
  });
  assert.equal(nested.stderr, '');
  assert.equal(nested.stdout, `unset\nunset\nunset\n${join(bin, 'gh')}\n${url}\n`);
  handlers.tool_execution_end(); assert.equal(entries.length, 1);
  run('gh pr create --fill'); handlers.tool_execution_end(); assert.equal(entries.length, 2);
  assert.equal(rows().length, 1);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(stripTerminalSequences(rows()[0]), 'PR · acme/repo#42 ↗ · open · CI passed · A title');
  assert.equal(stripTerminalSequences(rows(8)[0]), '#42');
  assert.equal(widgets.length, 2); // Clear, then mount; metadata refresh doesn't move the widget.
  assert.ok(redraws > 0);
  await handlers.session_shutdown();
  await handlers.session_start({}, ctx);
  assert.equal(rows().length, 1);
  handlers.session_tree(); assert.equal(rows().length, 1);
  await handlers.session_shutdown();
  process.env.PATH = oldPath; rmSync(base, { recursive: true, force: true });
});
