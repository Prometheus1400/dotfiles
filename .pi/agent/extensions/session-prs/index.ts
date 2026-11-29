import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, watch, type FSWatcher } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { truncateToWidth } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { renderPrRow, type Metadata } from './view.ts';

const TYPE = 'session-prs.receipt.v1';
const urlPattern = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/;
const widgetKey = 'session-prs';
const maxRows = 10;

export default function sessionPrs(pi: ExtensionAPI) {
  let dir = '', watcher: FSWatcher | undefined, ctx: ExtensionContext | undefined;
  let urls: string[] = [], meta = new Map<string, Metadata>(), queue = Promise.resolve(), generation = 0;
  let previous: Record<string, string | undefined> = {};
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
  const refresh = (url: string) => new Promise<void>(resolve => {
    const host = new URL(url).hostname, current = generation;
    execFile('gh', ['pr', 'view', url, '--json', 'url,title,state,isDraft,statusCheckRollup'], {
      cwd: ctx?.cwd, env: { ...process.env, GH_HOST: host }, timeout: 8000, maxBuffer: 1024 * 1024,
    }, (err, stdout) => {
      if (!err) try {
        const data = JSON.parse(stdout);
        if (current === generation && urls.includes(url) && typeof data.url === 'string' && data.url.toLowerCase() === url.toLowerCase()) {
          meta.set(url, data); draw();
        }
      } catch {}
      resolve();
    });
  });
  const restore = () => {
    generation++;
    urls = [];
    meta.clear();
    for (const entry of ctx?.sessionManager.getBranch() || []) {
      if (entry.type !== 'custom' || entry.customType !== TYPE) continue;
      const url = (entry.data as any)?.url;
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
  });
  pi.on('tool_execution_end', () => { scan(); });
  pi.on('session_tree', () => { scan(); restore(); for (const url of urls) void refresh(url); });
  pi.on('session_shutdown', async () => {
    generation++;
    watcher?.close();
    await queue;
    scan();
    requestRender = undefined;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
    }
    if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch {}
    dir = '';
  });
}
