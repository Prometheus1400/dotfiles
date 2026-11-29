import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const CUSTOM_TYPE = "date-context";
type DateContext = { date: string; timeZone: string };

// Read the clock and timezone per run; derive state from visible history so reloads,
// resumed sessions, branches, and compaction all use the same deduplication rule.
const reminder = (ctx: ExtensionContext) => {
  const now = new Date();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const content = [
    "<environment_context>",
    `Current local date: ${date}`,
    `Timezone: ${timeZone}`,
    "For the current time or time-sensitive calculations, run `date` using bash.",
    "</environment_context>",
  ].join("\n");
  const previous = ctx.sessionManager.buildSessionProjection().messages.findLast(
    (message) => message.role === "custom" && message.customType === CUSTOM_TYPE,
  );
  if (previous?.content === content) return;
  return { customType: CUSTOM_TYPE, content, display: true, details: { date, timeZone } };
};

export default function (pi: ExtensionAPI) {
  pi.registerMessageRenderer<DateContext>(CUSTOM_TYPE, ({ details }, { outputPad }, theme) => {
    if (!details) return;
    return new Text(theme.fg("dim", `Date context · ${details.date} · ${details.timeZone}`), outputPad ?? 0, 0);
  });

  pi.on("before_agent_start", (_event, ctx) => {
    const message = reminder(ctx);
    if (message) return { message };
  });

  // Compaction can run between tool turns without another before_agent_start.
  pi.on("session_compact", (_event, ctx) => {
    const message = reminder(ctx);
    if (message) pi.sendMessage(message, { triggerTurn: false });
  });
}
