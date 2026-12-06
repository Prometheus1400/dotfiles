import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { flag, group, int, key, ms, oneOf, readSettings, section, Type, type Config } from "../lib/settings.ts";

export const scopes = ["session", "repo", "all"] as const;

/** `settings.json` → `composer`. */
export const composerSettings = section(
  "composer",
  group({
    panel: group({
      enabled: flag(true, "Draw the composer as a panel on the user-message background"),
      shellHints: flag(true, "Show a `shell` / `local shell` hint and color the `!` / `!!` prefix"),
    }),
    recall: group({
      enabled: flag(true, "`↑` on an empty composer opens searchable prompt history"),
      defaultScope: oneOf(scopes, "repo", "Scope the picker opens in"),
      maxRows: int(5, "Most matches listed at once (also capped at a fifth of the terminal height)", { min: 1 }),
      maxPreviewRows: int(5, "Most preview rows under the matches (also capped at a fifth of the terminal height)", { min: 0 }),
      readConcurrency: int(4, "Session files read at once while loading history", { min: 1 }),
    }),
    stash: group({
      enabled: flag(true, "Stash, swap, and restore a prompt draft"),
      shortcut: key("ctrl+shift+s", "Key that stashes, restores, or swaps the draft"),
      previewColumns: int(96, "Widest stash preview in the footer, in terminal cells", { min: 1 }),
    }),
    queue: group({
      enabled: flag(true, "Queue messages sent while busy; escalate to steer or interrupt"),
      maxVisibleRows: Type.Optional(Type.Integer({ minimum: 1, description: "Most queued messages listed at once; all when unset" })),
      previewColumns: int(100, "Widest queued-message preview, in terminal cells", { min: 1 }),
    }),
    vimEscape: group({
      enabled: flag(true, "A two-key chord in pi-vim INSERT mode acts as Esc"),
      chord: Type.String({
        default: "jj",
        pattern: "^[a-z0-9`\\-=[\\];',./]{2}$",
        description: "Two keys typed in a row (lowercase letters, digits, or unshifted punctuation)",
      }),
      timeoutMs: ms(250, "Longest gap between the two keys", 1),
    }),
    clear: group({
      enabled: flag(true, "`/clear` starts a new session (alias for `/new`)"),
    }),
  }),
);

export type ComposerConfig = Config<typeof composerSettings>;

export const readComposer = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): ComposerConfig =>
  readSettings(pi, composerSettings, ctx);
