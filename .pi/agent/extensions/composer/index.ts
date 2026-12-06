// Composer input: panel, prompt recall, stash, message queue, vim escape chord, and /clear.
// `api.ts` and `focus.ts` are the shared decorator host and focus helpers other extensions use too.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerClear } from "./clear.ts";
import { readComposer, type ComposerConfig } from "./config.ts";
import { registerPanel } from "./panel.ts";
import { registerQueue, type Queue } from "./queue.ts";
import { registerRecall } from "./recall.ts";
import { registerStash } from "./stash.ts";
import { registerVimEscape } from "./vim-escape.ts";

const noQueue: Queue = { count: () => 0 };

export default function composer(pi: ExtensionAPI) {
  let config: ComposerConfig = readComposer(pi);
  pi.on("session_start", (_event, ctx) => {
    config = readComposer(pi, ctx);
  });
  const { panel, recall, stash, queue, vimEscape, clear } = config;
  if (panel.enabled) registerPanel(pi, () => config.panel);
  const steering = queue.enabled ? registerQueue(pi, () => config.queue) : noQueue;
  if (recall.enabled) registerRecall(pi, () => config.recall, steering);
  if (stash.enabled) registerStash(pi, () => config.stash);
  if (vimEscape.enabled) registerVimEscape(pi, () => config.vimEscape);
  if (clear.enabled) registerClear(pi);
}
