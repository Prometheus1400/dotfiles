import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

export type Reminder<D> = { readonly content: string; readonly details: D };

/** One kind of environment fact, injected as a visible custom message whenever it changes. */
export type ContextProvider<D> = {
  readonly customType: string;
  /** Transcript label for a stored reminder; undefined hides malformed entries. */
  readonly label: (details: unknown) => string | undefined;
  /** Current reminder, or undefined to inject nothing. `shown` is whether a reminder of this type is visible. */
  readonly build: (ctx: ExtensionContext, shown: boolean) => Reminder<D> | undefined | Promise<Reminder<D> | undefined>;
};

const wrap = (body: string) => `<environment_context>\n${body}\n</environment_context>`;

/**
 * Register a provider: inject on `before_agent_start` and again after `session_compact` (which can run between tool
 * turns without another start). Deduplication reads visible history so reloads, resumes, branches, and compaction agree.
 * The renderer is registered even when disabled so earlier reminders still replay.
 */
export function registerContextReminder<D>(pi: ExtensionAPI, provider: ContextProvider<D>, enabled: (ctx: ExtensionContext) => boolean) {
  const { customType } = provider;
  const next = async (ctx: ExtensionContext) => {
    if (!enabled(ctx)) return;
    const previous = ctx.sessionManager
      .buildSessionProjection()
      .messages.findLast(message => message.role === "custom" && message.customType === customType && "content" in message);
    const reminder = await provider.build(ctx, previous !== undefined);
    if (!reminder) return;
    const content = wrap(reminder.content);
    if (previous && "content" in previous && previous.content === content) return;
    return { customType, content, display: true, details: reminder.details };
  };

  pi.registerMessageRenderer(customType, ({ details }, { outputPad }, theme) => {
    const label = provider.label(details);
    return label === undefined ? undefined : new Text(theme.fg("dim", label), outputPad ?? 0, 0);
  });
  pi.on("before_agent_start", async (_event, ctx) => {
    const message = await next(ctx);
    if (message) return { message };
  });
  pi.on("session_compact", async (_event, ctx) => {
    const message = await next(ctx);
    if (message) pi.sendMessage(message, { triggerTurn: false });
  });
}
