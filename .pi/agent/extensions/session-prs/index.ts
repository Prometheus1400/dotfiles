import { execFile } from 'node:child_process';
import { StringEnum } from '@earendil-works/pi-ai';
import { truncateToWidth, Text } from '@earendil-works/pi-tui';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { detectEvents, eventMessage, parsePrTarget, prLabel, summarize, urlPattern, type PrEvent } from './events.ts';
import { renderPrRow, type Metadata } from './view.ts';

const TRACK = 'session-prs.track.v1';
const UNTRACK = 'session-prs.untrack.v1';
const CLEARED = 'session-prs.cleared.v1';
const STATUS = 'session-prs.status.v1';
const refreshIntervalMs = 60_000;
const widgetKey = 'session-prs';
const maxRows = 10;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export default function sessionPrs(pi: ExtensionAPI) {
  let ctx: ExtensionContext | undefined;
  let urls: string[] = [], generation = 0;
  const meta = new Map<string, Metadata>();
  const nudged = new Set<string>();
  const inFlight = new Map<string, Promise<Metadata | undefined>>();
  let timer: ReturnType<typeof setInterval> | undefined;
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

  const fetchMeta = (url: string): Promise<Metadata | undefined> => {
    const key = `${generation}:${url}`;
    const existing = inFlight.get(key);
    if (existing) return existing;
    const pending = new Promise<Metadata | undefined>(resolve => {
      execFile('gh', ['pr', 'view', url, '--json', 'url,title,state,isDraft,statusCheckRollup,reviewDecision'], {
        cwd: ctx?.cwd, env: { ...process.env, GH_HOST: new URL(url).hostname }, timeout: 8000, maxBuffer: 1024 * 1024,
      }, (err, stdout) => {
        if (!err) try {
          const data = JSON.parse(stdout);
          if (typeof data?.url === 'string' && same(data.url, url)) return resolve(data);
        } catch {}
        resolve(undefined);
      });
    }).finally(() => { inFlight.delete(key); });
    inFlight.set(key, pending);
    return pending;
  };

  const nudge = (url: string, event: PrEvent) => {
    const key = `${url.toLowerCase()}|${event}`;
    if (nudged.has(key)) return;
    nudged.add(key);
    pi.sendMessage(
      { customType: STATUS, content: eventMessage(url, event), display: true, details: { url, event } },
      { deliverAs: 'nextTurn' },
    );
  };

  const apply = (url: string, data: Metadata, notify: boolean) => {
    const previous = meta.get(url);
    meta.set(url, data);
    draw();
    if (notify) for (const event of detectEvents(previous, data)) nudge(url, event);
  };

  /** Fetches current status for a tracked PR. Resolves false when GitHub could not be read. */
  const refresh = async (url: string, notify = true): Promise<boolean> => {
    const current = generation;
    const data = await fetchMeta(url);
    if (!data || current !== generation || !urls.includes(url)) return false;
    apply(url, data, notify);
    return true;
  };

  const refreshAll = (notify = true) => Promise.all(urls.map(url => refresh(url, notify)));

  const addTracked = (url: string) => {
    urls = [url, ...urls.filter(x => !same(x, url))];
    pi.appendEntry(TRACK, { url });
    draw();
  };

  const removeTracked = (url: string) => {
    urls = urls.filter(x => !same(x, url));
    meta.delete(url);
    pi.appendEntry(UNTRACK, { url });
    draw();
  };

  const reset = () => {
    generation++;
    urls = [];
    meta.clear();
  };

  const restore = () => {
    reset();
    for (const entry of ctx?.sessionManager.getBranch() || []) {
      const data = (entry as { data?: unknown; details?: unknown }).data ?? (entry as { details?: unknown }).details;
      const url = (data as { url?: unknown } | undefined)?.url;
      const customType = (entry as { customType?: string }).customType;
      if (entry.type === 'custom_message' && customType === STATUS && typeof url === 'string') {
        nudged.add(`${url.toLowerCase()}|${(data as { event?: string }).event}`);
        continue;
      }
      if (entry.type !== 'custom') continue;
      if (customType === CLEARED) urls = [];
      else if (customType === TRACK && typeof url === 'string' && urlPattern.test(url)) urls = [url, ...urls.filter(x => !same(x, url))];
      else if (customType === UNTRACK && typeof url === 'string') urls = urls.filter(x => !same(x, url));
    }
    draw();
  };

  const text = (value: string, details: Record<string, unknown> = {}) => ({ content: [{ type: 'text' as const, text: value }], details });
  const resolveTarget = (input: string | undefined) => {
    const url = input && parsePrTarget(input);
    if (!url) throw new Error('Expected a PR URL (https://host/owner/repo/pull/N) or owner/repo#N');
    return urls.find(x => same(x, url)) ?? url;
  };

  pi.registerTool({
    name: 'pr',
    label: 'PR',
    description: [
      'Track pull requests for this session. Tracked PRs show in a status widget for the user and are polled every minute;',
      'when one is merged or closed, or CI fails or changes are requested, a status message arrives in the transcript.',
      'Actions: track (url) starts tracking an existing PR; untrack (url) stops; refresh (url optional) fetches current state, CI and review status for one tracked PR or all of them.',
      'Call track right after creating or being handed any PR you own or are shepherding, and untrack once it is merged or closed.',
    ].join(' '),
    promptSnippet: 'Track PRs created or shepherded in this session (track, untrack, refresh)',
    promptGuidelines: [
      'Use pr with action "track" immediately after creating a pull request (for example after gh pr create) or when the user hands you a PR to shepherd.',
      'Use pr with action "untrack" when a pr status message reports a PR merged or closed, or when you are done with a PR.',
      'Use pr with action "refresh" to read the current state, CI and review status of tracked PRs instead of running gh pr view.',
    ],
    parameters: Type.Object({
      action: StringEnum(['track', 'untrack', 'refresh'] as const),
      url: Type.Optional(Type.String({ description: 'PR URL (https://host/owner/repo/pull/N) or owner/repo#N. Required for track and untrack.' })),
    }),
    async execute(_id, params) {
      if (params.action === 'refresh') {
        const targets = params.url ? [resolveTarget(params.url)] : urls;
        if (params.url && !urls.includes(targets[0])) throw new Error(`${prLabel(targets[0])} is not tracked`);
        if (!targets.length) return text('No PRs tracked');
        const results = await Promise.all(targets.map(url => refresh(url, false)));
        const lines = targets.map((url, i) => results[i] ? summarize(url, meta.get(url)) : `${summarize(url, meta.get(url))} (could not refresh)`);
        return text(lines.join('\n'), { urls: targets });
      }
      const url = resolveTarget(params.url);
      if (params.action === 'untrack') {
        if (!urls.includes(url)) return text(`${prLabel(url)} was not tracked`, { url });
        removeTracked(url);
        return text(`Stopped tracking ${prLabel(url)}`, { url });
      }
      const data = await fetchMeta(url);
      if (!data) throw new Error(`Could not read ${prLabel(url)} with gh; check the URL, gh authentication and connectivity`);
      if (!urls.includes(url)) addTracked(url);
      apply(url, data, false);
      const terminal = data.state === 'MERGED' || data.state === 'CLOSED';
      return text(`Tracking ${summarize(url, data)}${terminal ? '\nAlready finished; call untrack when done with it.' : ''}`, { url });
    },
  });

  pi.registerMessageRenderer(STATUS, (message, { outputPad }, theme) =>
    new Text(theme.fg('dim', 'PR · ') + theme.fg('muted', String(message.content)), outputPad, 0));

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
      const results = await refreshAll();
      if (current !== generation) return;
      const count = results.filter(Boolean).length;
      if (count === results.length) context.ui.notify(`Refreshed ${count} ${count === 1 ? 'PR' : 'PRs'}`, 'info');
      else context.ui.notify(`Refreshed ${count} of ${results.length} PRs · check gh authentication or connectivity`, 'warning');
    },
  });

  // Safety net: a successful `gh pr create` that printed a PR URL starts tracking even if the agent forgets.
  pi.on('tool_result', async event => {
    if (event.toolName !== 'bash' || event.isError) return;
    const command = (event.input as { command?: unknown } | undefined)?.command;
    if (typeof command !== 'string' || !/\bgh\s+pr\s+create\b/.test(command)) return;
    const output = event.content.flatMap(part => part.type === 'text' ? part.text.split('\n') : []);
    const url = output.map(line => line.trim()).filter(line => urlPattern.test(line)).at(-1);
    if (!url || urls.some(x => same(x, url))) return;
    addTracked(url);
    void refresh(url, false);
  });

  pi.on('session_start', async (_event, context) => {
    ctx = context;
    restore();
    void refreshAll();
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
  pi.on('session_tree', () => { restore(); void refreshAll(); });
  pi.on('session_shutdown', async () => {
    clearInterval(timer);
    reset();
    ctx = undefined;
    requestRender = undefined;
  });
}
