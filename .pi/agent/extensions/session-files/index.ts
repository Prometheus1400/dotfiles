// /changed opens unstaged files in a Git checkout.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerChanged } from "./changed.ts";
import { readChangedFiles, type ChangedFilesConfig } from "./config.ts";

export default function (pi: ExtensionAPI) {
  let changed: ChangedFilesConfig = readChangedFiles(pi);
  pi.on("session_start", (_event, ctx) => {
    changed = readChangedFiles(pi, ctx);
  });
  if (changed.enabled) registerChanged(pi, () => changed);
}
