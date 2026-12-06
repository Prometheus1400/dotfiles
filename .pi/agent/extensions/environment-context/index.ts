import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { flag, group, ms, readSettings, section } from "../lib/settings.ts";
import { dateContext } from "./date.ts";
import { registerContextReminder } from "./reminder.ts";
import { rexContext } from "./rex.ts";

/** `settings.json` → `environmentContext`. */
export const settings = section(
  "environmentContext",
  group({
    date: group({ enabled: flag(true, "Inject the local date and timezone") }),
    rex: group({
      enabled: flag(true, "Tell the model whether it runs in a verified Rex pane"),
      timeoutMs: ms(1000, "Timeout for `rex whoami --json`", 1),
    }),
  }),
);

export default function (pi: ExtensionAPI) {
  const config = (ctx?: ExtensionContext) => readSettings(pi, settings, ctx);
  registerContextReminder(pi, dateContext, ctx => config(ctx).date.enabled);
  registerContextReminder(
    pi,
    rexContext(pi, () => config().rex.timeoutMs),
    ctx => config(ctx).rex.enabled,
  );
}
