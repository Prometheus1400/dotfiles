import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { flag, group, int, ms, readSettings, section, type Config } from "../lib/settings.ts";

/** `settings.json` → `sessionPrs`. */
export const sessionPrsSettings = section(
  "sessionPrs",
  group({
    pollIntervalMs: ms(60_000, "How often open tracked PRs are polled", 5_000),
    maxRows: int(10, "Most PRs listed in the widget", { min: 1 }),
    autoTrackCreated: flag(true, "A successful `gh pr create` that prints a PR URL starts tracking it"),
  }),
);

export type SessionPrsConfig = Config<typeof sessionPrsSettings>;

export const readSessionPrs = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): SessionPrsConfig =>
  readSettings(pi, sessionPrsSettings, ctx);
