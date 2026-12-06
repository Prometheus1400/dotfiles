// Chips in sent user messages: start lookups on input, render chips in Markdown, and refresh mounted rows when a
// lookup lands.
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { textOf } from "../lib/text.ts";
import { registerTranscriptDecoration } from "../native-transcript/insertion.ts";
import { chipOptions, findChips, renderChips } from "./chips.ts";
import type { LinksConfig } from "./config.ts";
import { createLookups, type LookupDeps } from "./lookups.ts";
import { startMcp } from "./mcp.ts";
import { fetchPr } from "./pr.ts";

export type ChipDeps = Partial<Omit<LookupDeps, "limits">>;

type ChipsPi = Pick<ExtensionAPI, "on" | "registerMarkdownTransformer">;

export function registerChips(pi: ChipsPi, config: () => LinksConfig, deps: ChipDeps = {}): void {
  const lookups = createLookups({
    cachePath: deps.cachePath ?? join(getAgentDir(), "gdoc-chips-cache.json"),
    openServer:
      deps.openServer ??
      (() => {
        const { driveServer: [command, ...args] = [], driveStartMs } = config();
        return command ? startMcp(command, args, driveStartMs) : Promise.reject(new Error("links.driveServer is not set"));
      }),
    lookupPr: deps.lookupPr ?? ((url, cwd) => fetchPr(url, cwd, config().prTimeoutMs)),
    limits: config,
  });

  let active = true;
  pi.on("input", ({ text }, ctx) => {
    if (ctx.mode === "tui") for (const chip of findChips(text, chipOptions(config()))) lookups.fetch(chip, ctx.cwd);
  });

  pi.registerMarkdownTransformer(
    text => {
      const { titleCells } = config();
      return renderChips(
        text,
        chip => {
          const preview = lookups.previewFor(chip);
          return preview && truncateToWidth(preview, titleCells, "…");
        },
        chipOptions(config()),
      );
    },
    { messageTypes: ["user"] },
  );

  const unregister = registerTranscriptDecoration("gdoc-chips", ({ displayMessage }) => {
    if (!lookups.busy || displayMessage.role !== "user") return;
    const pending = findChips(textOf(displayMessage.content), chipOptions(config())).flatMap(({ key }) => {
      const lookup = lookups.pending(key);
      return lookup ? [lookup] : [];
    });
    if (!pending.length) return;
    return {
      afterInsert(_nativeRows, refreshNativeRows) {
        for (const lookup of pending) {
          void lookup.then(found => {
            if (active && found) refreshNativeRows();
          });
        }
      },
    };
  });

  pi.on("session_shutdown", () => {
    active = false;
    lookups.shutdown();
    unregister();
  });
}
