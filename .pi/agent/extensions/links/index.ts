// URL styling in the composer and sent messages, and chips for known link types. Original URLs stay the click target.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readLinks, type LinksConfig } from "./config.ts";
import { registerChips, type ChipDeps } from "./previews.ts";
import { registerLinkStyle } from "./style.ts";

export default function links(pi: ExtensionAPI, deps: ChipDeps = {}) {
  let config: LinksConfig = readLinks(pi);
  if (!config.enabled) return;
  pi.on("session_start", (_event, ctx) => {
    config = readLinks(pi, ctx);
  });
  if (config.style) registerLinkStyle(pi);
  registerChips(pi, () => config, deps);
}
