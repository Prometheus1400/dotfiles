import { flag, group, readSettings, section, text, type Config } from "../lib/settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/** `settings.json` → `changedFiles`. */
export const changedFilesSettings = section(
  "changedFiles",
  group({
    enabled: flag(true, "Register `/changed`"),
    editor: text("nvim", "Editor when `$PI_CHANGED_EDITOR` and `$EDITOR` are unset"),
    nvimTreeKey: text("<leader>tc", "nvim keymap that reopens the changed-files tree"),
  }),
);

export type ChangedFilesConfig = Config<typeof changedFilesSettings>;

export const readChangedFiles = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): ChangedFilesConfig =>
  readSettings(pi, changedFilesSettings, ctx);
