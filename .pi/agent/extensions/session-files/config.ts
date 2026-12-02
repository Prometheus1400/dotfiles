import { flag, group, int, readSettings, section, text, type Config } from "../lib/settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const MiB = 1024 * 1024;

/** `settings.json` → `changedFiles`. */
export const changedFilesSettings = section(
  "changedFiles",
  group({
    enabled: flag(true, "Register `/changed`"),
    editor: text("nvim", "Editor when `$PI_CHANGED_EDITOR` and `$EDITOR` are unset"),
    nvimTreeKey: text("<leader>tc", "nvim keymap that reopens the changed-files tree"),
  }),
);

/** `settings.json` → `rewind`. The 8 MiB per-file ceiling stays fixed. */
export const rewindSettings = section(
  "rewind",
  group({
    enabled: flag(true, "Register `/rewind` and journal Pi's `edit` and `write` calls"),
    maxPrompts: int(50, "Prompts of rewind history kept in memory", { min: 1 }),
    maxWrites: int(1024, "Recorded writes kept in memory", { min: 1 }),
    maxJournalBytes: int(32 * MiB, "Original file contents kept in memory, in bytes", { min: 1 }),
    previewPageSize: int(6, "Files shown per page in the rewind confirmation", { min: 1 }),
  }),
);

export type ChangedFilesConfig = Config<typeof changedFilesSettings>;
export type RewindConfig = Config<typeof rewindSettings>;

export const readChangedFiles = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): ChangedFilesConfig =>
  readSettings(pi, changedFilesSettings, ctx);

export const readRewind = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): RewindConfig =>
  readSettings(pi, rewindSettings, ctx);
