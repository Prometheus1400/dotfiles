import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ContextProvider } from "./reminder.ts";

const hints = {
  verified: {
    label: "Rex context · pane verified",
    content: "Running in Rex. `$REX_BLOCK` identifies this terminal pane.",
  },
  unverified: {
    label: "Rex context · pane unverified",
    content: "Rex pane unverified. `$REX_BLOCK` and implicit Rex targets are not reliable for this process.",
  },
  outside: {
    label: "Rex context · no pane",
    content: "No Rex pane is set for this process.",
  },
} as const;
type PaneState = keyof typeof hints;

const isPaneState = (value: unknown): value is PaneState => typeof value === "string" && Object.hasOwn(hints, value);

async function paneState(pi: ExtensionAPI, timeout: number): Promise<PaneState> {
  const block = process.env.REX_BLOCK;
  if (!block) return "outside";
  try {
    const result = await pi.exec("rex", ["whoami", "--json"], { timeout, maxBuffer: 32 * 1024 });
    if (result.code === 0 && process.env.REX_BLOCK === block) {
      const identity = JSON.parse(result.stdout);
      if (identity?.block_id === block && typeof identity.session_id === "string" && identity.session_id) return "verified";
    }
  } catch {
    // An inherited ID alone doesn't prove the pane is still available.
  }
  return "unverified";
}

/** Whether `$REX_BLOCK` names a verified Rex pane. Outside Rex, says so only to retract an earlier reminder. */
export const rexContext = (pi: ExtensionAPI, timeoutMs: () => number): ContextProvider<PaneState> => ({
  customType: "rex-context",
  label: details => (isPaneState(details) ? hints[details].label : undefined),
  async build(_ctx, shown) {
    const state = await paneState(pi, timeoutMs());
    if (state === "outside" && !shown) return;
    return { content: hints[state].content, details: state };
  },
});
