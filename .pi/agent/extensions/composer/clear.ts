// /clear: alias for /new (start a fresh session; the old one stays resumable).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export function registerClear(pi: ExtensionAPI) {
  pi.registerCommand("clear", {
    description: "Start a new session (alias for /new)",
    handler: async (_args, ctx) => {
      await ctx.waitForIdle();
      await ctx.newSession();
    },
  });
}
