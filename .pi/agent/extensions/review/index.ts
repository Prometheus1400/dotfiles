import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { hyperlink } from '@earendil-works/pi-tui';
import { startReviewServer, type Delivery, type Message, type ReviewServer } from './server.ts';
import { createContextView } from './context.ts';

const activityKey = 'pi-dashboard';
type Page = 'review' | 'dashboard';
type Handoff = { server: ReviewServer; page: Page; target?: string; timer: ReturnType<typeof setTimeout> };
// Pi reloads extension modules on /new. Park only the detached listener in process memory.
const handoffKey = Symbol.for('pi-dashboard.handoff');
const processState = globalThis as typeof globalThis & { [handoffKey]?: Handoff };

function appearanceDefaults(pi: ExtensionAPI) {
  const review = (pi.getSettings() as Record<string, unknown>).review;
  if (!review || typeof review !== 'object') return {};
  const { theme, markdownTheme } = review as Record<string, unknown>;
  return {
    theme: typeof theme === 'string' ? theme : undefined,
    markdownTheme: typeof markdownTheme === 'string' ? markdownTheme : undefined,
  };
}

export default function (pi: ExtensionAPI) {
  let live: ReviewServer | undefined;
  let opening: Promise<ReviewServer> | undefined;
  let queued: Delivery | undefined;
  let active: { job: Delivery; started: boolean; reply?: string } | undefined;
  let launchTimer: ReturnType<typeof setTimeout> | undefined;
  let label = 'Ready';
  let shuttingDown = false;
  let landing: Page = 'dashboard';
  const context = createContextView();
  const linkFor = (page: typeof landing) => live && (page === 'dashboard' ? live.url.replace('/#', '/context#') : live.url);
  pi.on('context_with_system', event => { if (live) context.observe(event.messages); });
  pi.on('session_tree', () => { context.reset(); });
  pi.on('session_compact', () => { context.clearObservation(); });

  function paint(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    const url = linkFor(landing);
    if (ctx.mode !== 'tui') {
      ctx.ui.setWidget(activityKey, url ? [`Dashboard · ${label}`, url] : undefined);
      return;
    }
    if (!url) { ctx.ui.setStatus(activityKey, undefined); return; }
    const theme = ctx.ui.theme;
    const color = label.endsWith('failed') ? 'error' : label === 'Ready' || label.endsWith('sent') ? 'success' : 'warning';
    const dot = theme.fg(color, '●');
    const status = theme.fg('muted', label);
    const link = hyperlink(theme.fg('accent', 'Open ↗'), url);
    ctx.ui.setStatus(activityKey, [theme.fg('accent', 'dashboard'), `${dot} ${status}`, link].join(theme.fg('dim', ' · ')));
  }
  function setState(ctx: ExtensionContext, job: Delivery, state: Message['state'], reply?: string) {
    live?.update(job.id, { state, reply });
    const noun = job.kind === 'ask' ? 'Question' : 'Review';
    label = `${noun} ${state === 'running' || state === 'answered' ? 'sent' : state}`;
    paint(ctx);
  }
  function clearLaunchTimer() { clearTimeout(launchTimer); launchTimer = undefined; }
  function pump(ctx: ExtensionContext) {
    if (!live || !queued || active || !ctx.isIdle()) return;
    const job = queued;
    queued = undefined;
    if (!ctx.model) { setState(ctx, job, 'failed', 'No model is selected in Pi.'); return; }
    active = { job, started: false };
    // Rejected or intercepted input may never emit a user message or a settle event.
    launchTimer = setTimeout(() => {
      if (active?.job !== job || active.started) return;
      active = undefined;
      setState(ctx, job, 'failed', 'Pi did not start the request. Check the terminal.');
    }, 30_000);
    launchTimer.unref();
    try { pi.sendUserMessage(job.prompt, { deliverAs: 'followUp' }); }
    catch {
      clearLaunchTimer();
      active = undefined;
      setState(ctx, job, 'failed', 'Pi could not accept the request. Check the terminal.');
    }
  }
  async function release(ctx: ExtensionContext) {
    const current = live;
    const starting = opening;
    live = opening = undefined;
    current?.detach();
    context.reset();
    queued = undefined;
    active = undefined;
    clearLaunchTimer();
    label = 'Ready';
    paint(ctx);
    if (current) return current;
    const opened = await starting?.catch(() => undefined);
    opened?.detach();
    return opened;
  }
  function binding(ctx: ExtensionContext): Parameters<typeof startReviewServer> {
    return [ctx.cwd, job => {
      if (!live || shuttingDown) throw new Error('This Pi session has ended.');
      if (!ctx.model) throw new Error('Select a model in Pi before sending a review.');
      queued = job;
      setState(ctx, job, 'queued');
      setImmediate(() => pump(ctx));
    }, appearanceDefaults(pi), context.routes(ctx)];
  }

  pi.on('session_start', (event, ctx) => {
    const handoff = processState[handoffKey];
    if (event.reason !== 'new' || !ctx.hasUI || !handoff) return;
    if (handoff.target !== undefined && handoff.target !== ctx.sessionManager.getSessionFile()) return;
    handoff.server.attach(...binding(ctx));
    delete processState[handoffKey];
    clearTimeout(handoff.timer);
    landing = handoff.page;
    live = handoff.server;
    paint(ctx);
  });

  for (const page of ['dashboard', 'review'] as const) pi.registerCommand(page, {
    description: page === 'dashboard' ? 'Start the local Pi dashboard, show its URL, or stop it' : 'Open code and Markdown review in the local dashboard',
    getArgumentCompletions: prefix => ['url', 'stop'].filter(action => action.startsWith(prefix.trimStart())).map(action => ({ value: action, label: action })),
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const action = args.trim();
      if (action === 'stop') { await (await release(ctx))?.close(); return; }
      if (action === 'url') { ctx.ui.notify(linkFor(page) ?? `Run /${page} to start the dashboard.`, 'info'); return; }
      if (action) { ctx.ui.notify(`Usage: /${page}, /${page} url, or /${page} stop`, 'warning'); return; }
      if (shuttingDown) return;
      landing = page;
      if (live) { paint(ctx); return; }
      const starting = opening ??= startReviewServer(...binding(ctx));
      try {
        const server = await starting;
        if (opening !== starting) return;
        opening = undefined;
        live = server;
        paint(ctx);
      } catch (e) {
        if (opening !== starting) return;
        opening = undefined;
        ctx.ui.notify(`Could not start dashboard: ${(e as Error).message}`, 'error');
      }
    },
  });

  pi.on('message_end', (event, ctx) => {
    if (!live || !active) return;
    const message = event.message;
    if (message.role === 'user') {
      const text = typeof message.content === 'string' ? message.content : message.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      if (text.includes(`[${active.job.id}]`)) {
        clearLaunchTimer();
        active.started = true;
        setState(ctx, active.job, 'running');
      }
    } else if (active.started && message.role === 'assistant' && message.stopReason === 'stop') {
      const reply = message.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
      if (reply) active.reply = reply.slice(0, 16_000);
    }
  });
  pi.on('agent_settled', (event, ctx) => {
    if (active?.started) {
      const {job, reply} = active;
      active = undefined;
      if (event.aborted || !reply) setState(ctx, job, 'failed', event.aborted ? 'The Pi run was stopped.' : 'Pi finished without a text reply. Check the terminal.');
      else setState(ctx, job, 'answered', reply);
    }
    if (queued) setImmediate(() => pump(ctx));
  });
  pi.on('session_shutdown', async (event, ctx) => {
    shuttingDown = true;
    const server = await release(ctx);
    if (!server) return;
    if (event.reason !== 'new') { await server.close(); return; }
    const timer = setTimeout(() => {
      if (processState[handoffKey]?.server === server) delete processState[handoffKey];
      void server.close();
    }, 30_000);
    timer.unref();
    processState[handoffKey] = { server, page: landing, target: event.targetSessionFile, timer };
  });
}
