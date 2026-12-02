// /changed and /rewind. Opening files reads the session branch; rewind journals its own pre-write snapshots.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerChanged } from "./changed.ts";
import { readChangedFiles, readRewind, type ChangedFilesConfig, type RewindConfig } from "./config.ts";
import { registerRewind } from "./rewind.ts";

export default function (pi: ExtensionAPI) {
  let changed: ChangedFilesConfig = readChangedFiles(pi);
  let rewind: RewindConfig = readRewind(pi);
  pi.on("session_start", (_event, ctx) => {
    changed = readChangedFiles(pi, ctx);
    rewind = readRewind(pi, ctx);
  });
  // /changed first: Pi suffixes a command whose name is already taken, and it ships its own /rewind.
  if (changed.enabled) registerChanged(pi, () => changed);
  if (rewind.enabled) registerRewind(pi, () => rewind);
}
