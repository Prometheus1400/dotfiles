import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { flag, group, int, ms, readSettings, section, text, Type, type Config } from "../lib/settings.ts";

/** `settings.json` → `links`. */
export const linksSettings = section(
  "links",
  group({
    enabled: flag(true, "Style URLs and show link chips"),
    style: flag(true, "Underline URLs in the composer and in sent messages in the link color"),
    driveServer: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        description:
          "Command and arguments for a Google Drive MCP server (stdio, `get_file` tool) that supplies Docs titles; Docs chips show without a title when unset",
      }),
    ),
    driveStartMs: ms(15_000, "Timeout for starting the Google Drive MCP server", 1),
    driveCallMs: ms(8_000, "Timeout for one Drive title lookup", 1),
    driveIdleMs: ms(60_000, "Idle time before the Drive MCP server stops", 1),
    maxPendingPrs: int(8, "PR title lookups running at once", { min: 1 }),
    prTimeoutMs: ms(8_000, "Timeout for one `gh pr view` title lookup", 1),
    titleCells: int(140, "Widest title shown in a chip, in terminal cells", { min: 1 }),
    jenkinsHosts: Type.Array(text("", "A Jenkins controller hostname"), {
      default: [],
      description: "Jenkins controller hostnames whose build links get chips",
    }),
    providers: group({
      docs: flag(true, "Google Docs, Sheets, and Slides chips with the file title"),
      slack: flag(true, "Slack channel, DM, message, and thread chips"),
      jenkins: flag(true, "Jenkins build chips"),
      prs: flag(true, "GitHub PR chips with the PR title"),
    }),
  }),
);

export type LinksConfig = Config<typeof linksSettings>;
export type Providers = LinksConfig["providers"];
export type ProviderId = keyof Providers;

export const readLinks = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): LinksConfig =>
  readSettings(pi, linksSettings, ctx);
