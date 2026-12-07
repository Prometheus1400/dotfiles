import { flag, group, readSettings, section } from "../lib/settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/** `settings.json` → `changedFiles`. */
export const changedFilesSettings = section(
  "changedFiles",
  group({
    enabled: flag(true, "Register `/changed`"),
  }),
);

export const readChangedFiles = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext) =>
  readSettings(pi, changedFilesSettings, ctx);
