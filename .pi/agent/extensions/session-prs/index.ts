import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, watch, type FSWatcher } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { truncateToWidth } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { renderPrRow, type Metadata } from './view.ts';

const TYPE = 'session-prs.receipt.v1';
const CLEARED = 'session-prs.cleared.v1';
const refreshIntervalMs = 60_000;
const urlPattern = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/;
const widgetKey = 'session-prs';
const maxRows = 10;

export default function sessionPrs(pi: ExtensionAPI) {
  let dir = '', watcher: FSWatcher | undefined, ctx: ExtensionContext | undefined;
  let urls: string[] = [], meta = new Map<string, Metadata>(), queue = Promise.resolve(), generation = 0;
  let previous: Record<string, string | undefined> = {};
  let timer: ReturnType<typeof setInterval> | undefined;
  const inFlight = new Map<string, Promise<boolean>>();
  const names = ['PI_SESSION_PRS_DIR', 'PI_SESSION_PRS_BIN', 'PI_SESSION_PRS_PID'];
  let requestRender: (() => void) | undefined;
  const draw = () => {
    if (!ctx?.hasUI) return;
    if (!urls.length) return ctx.ui.setWidget(widgetKey, undefined);
    if (ctx.mode !== 'tui') {
      ctx.ui.setWidget(widgetKey, urls.map(url => renderPrRow(url, meta.get(url))));
      return;
    }
    if (requestRender) return requestRender();
    ctx.ui.setWidget(widgetKey, (tui, theme) => {
      requestRender = () => tui.requestRender();
      return {
        render(width) {
          if (width < 1) return [];
          const lines = urls.slice(0, maxRows).map(url => renderPrRow(url, meta.get(url), width, theme));
          if (urls.length > maxRows) lines.push(theme.fg('dim', truncateToWidth(`+${urls.length - maxRows} more`, width, '…')));
          return lines;
        },
        invalidate() {},
        dispose() { requestRender = undefined; },
      };
    }, { placement: 'aboveEditor' });
  };
  const refresh = (url: string): Promise<boolean> => {
    const current = generation, key = `${current}:${url}`;
    const existing = inFlight.get(key);
    if (existing) return existing;
    const pending = new Promise<boolean>(resolve => {
      execFile('gh', ['pr', 'view', url, '--json', 'url,title,state,isDraft,statusCheckRollup'], {
        cwd: ctx?.cwd, env: { ...process.env, GH_HOST: new URL(url).hostname }, timeout: 8000, maxBuffer: 1024 * 1024,
      }, (err, stdout) => {
        if (!err && current === generation && urls.includes(url)) try {
          const data = JSON.parse(stdout);
          if (typeof data?.url === 'string' && data.url.toLowerCase() === url.toLowerCase()) {
            meta.set(url, data);
            draw();
            return resolve(true);
          }
        } catch {}
        resolve(false);
      });
    }).finally(() => { inFlight.delete(key); });
    inFlight.set(key, pending);
    return pending;
  };
  const reset = () => {
    generation++;
    urls = [];
    meta.clear();
  };
  const restore = () => {
    reset();
    for (const entry of ctx?.sessionManager.getBranch() || []) {
      if (entry.type !== 'custom') continue;
      if (entry.customType === CLEARED) {
        urls = [];
        continue;
      }
      if (entry.customType !== TYPE) continue;
      const url = (entry.data as { url?: unknown } | undefined)?.url;
      if (typeof url !== 'string' || !urlPattern.test(url)) continue;
      urls = [url, ...urls.filter(x => x.toLowerCase() !== url.toLowerCase())];
    }
    draw();
  };
  const scan = () => {
    if (!dir) return;
    let files: string[];
    try { files = readdirSync(dir).filter(n => n.endsWith('.receipt')).sort(); } catch { return; }
    for (const file of files) {
      const p = join(dir, file);
      let url = '';
      try { url = readFileSync(p, 'utf8'); unlinkSync(p); } catch { continue; }
      if (!urlPattern.test(url)) continue;
      urls = [url, ...urls.filter(x => x.toLowerCase() !== url.toLowerCase())];
      pi.appendEntry(TYPE, { url });
      draw();
      void refresh(url);
    }
  };
  pi.registerCommand('prs', {
    description: '[refresh|clear] — Refresh session PRs or dismiss the widget',
    getArgumentCompletions: prefix => [
      { value: 'refresh', label: 'refresh', description: 'Fetch current PR and CI status' },
      { value: 'clear', label: 'clear', description: 'Dismiss tracked PRs on this session branch' },
    ].filter(action => action.value.startsWith(prefix.trimStart())),
    handler: async (args, context) => {
      const action = args.trim();
      if (action && action !== 'refresh' && action !== 'clear') {
        context.ui.notify('Usage: /prs [refresh|clear]', 'warning');
        return;
      }
      scan();
      if (!urls.length) {
        context.ui.notify('No PRs tracked on this session branch', 'info');
        return;
      }
      if (action === 'clear') {
        pi.appendEntry(CLEARED);
        reset();
        draw();
        context.ui.notify('Cleared PRs from this session branch', 'info');
        return;
      }
      const current = generation;
      const results = await Promise.all(urls.map(refresh));
      if (current !== generation) return;
      const count = results.filter(Boolean).length;
      if (count === results.length) context.ui.notify(`Refreshed ${count} ${count === 1 ? 'PR' : 'PRs'}`, 'info');
      else context.ui.notify(`Refreshed ${count} of ${results.length} PRs · check gh authentication or connectivity`, 'warning');
    },
  });
  pi.on('session_start', async (_event, context) => {
    ctx = context;
    for (const name of names) previous[name] = process.env[name];
    dir = mkdtempSync(join(tmpdir(), 'pi-session-prs-'));
    process.env.PI_SESSION_PRS_DIR = dir;
    process.env.PI_SESSION_PRS_BIN = join(dirname(fileURLToPath(import.meta.url)), 'bin');
    process.env.PI_SESSION_PRS_PID = String(process.pid);
    restore();
    watcher = watch(dir, () => { queue = queue.then(scan).catch(() => {}); });
    watcher.unref();
    for (const url of urls) void refresh(url);
    if (context.mode === 'tui') {
      timer = setInterval(() => {
        for (const url of urls) {
          const state = meta.get(url)?.state;
          if (state !== 'CLOSED' && state !== 'MERGED') void refresh(url);
        }
      }, refreshIntervalMs);
      timer.unref();
    }
  });
  pi.on('tool_execution_end', () => { scan(); });
  pi.on('session_tree', () => { scan(); restore(); for (const url of urls) void refresh(url); });
  pi.on('session_shutdown', async () => {
    clearInterval(timer);
    watcher?.close();
    await queue;
    scan();
    reset();
    ctx = undefined;
    requestRender = undefined;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
    if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch {}
    dir = '';
  });
}
