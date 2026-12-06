// /changed: open files changed in a checkout. nvim shows them as a docked Snacks tree
// with a quickfix list for ]q / :cn.
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { collectChanges, discoverCheckouts } from "./changes.ts";
import type { ChangedFilesConfig } from "./config.ts";
import { editorCommand, resolveEditor, runEditor } from "./editor.ts";

export const registerChanged = (pi: ExtensionAPI, config: () => ChangedFilesConfig | undefined) => {
  let running = false;
  const openChanged = async (ctx: ExtensionContext) => {
    if (running) return;
    running = true;
    try {
      const options = config();
      if (!options?.enabled || ctx.mode !== "tui") return;
      if (!ctx.isIdle()) {
        ctx.ui.notify("Agent is busy; try /changed when it's idle", "warning");
        return;
      }

      let checkoutCwd = ctx.cwd;
      let changes: Awaited<ReturnType<typeof collectChanges>>;
      try {
        const checkouts = await discoverCheckouts(ctx.cwd);
        if (checkouts.length > 1) {
          const selected = await ctx.ui.select(
            "Choose checkout",
            checkouts.map(checkout => checkout.name),
          );
          if (!selected) return;
          const checkout = checkouts.find(candidate => candidate.name === selected);
          if (!checkout) return;
          checkoutCwd = checkout.cwd;
        } else {
          const checkout = checkouts[0];
          if (!checkout) return;
          checkoutCwd = checkout.cwd;
        }
        changes = await collectChanges(checkoutCwd);
      } catch (error) {
        ctx.ui.notify(`Could not read changes: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }

      if (changes.deleted.length > 0) {
        ctx.ui.notify(`Deleted files (not opened): ${changes.deleted.join(", ")}`, "info");
      }
      if (changes.files.length === 0) {
        if (changes.deleted.length === 0) ctx.ui.notify("No files changed in this checkout", "info");
        return;
      }

      const { editor, nvimTreeKey } = options;
      const dir = mkdtempSync(join(tmpdir(), "pi-changed-"));
      const [cmd, args] = editorCommand(changes.files, dir, resolveEditor(process.env, editor), nvimTreeKey, homedir());
      try {
        const run = await ctx.ui.custom<Awaited<ReturnType<typeof runEditor>>>((tui, _theme, _kb, done) => {
          void runEditor(
            cmd,
            args,
            checkoutCwd,
            () => tui.stop(),
            () => {
              tui.start();
              tui.requestRender(true);
            },
          ).then(done);
          return { render: () => [], invalidate: () => {} };
        });
        if (run?.error) ctx.ui.notify(`Failed to launch ${cmd}: ${run.error}`, "error");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      running = false;
    }
  };

  pi.registerCommand("changed", {
    description: "Open files changed in a checkout in $EDITOR (sidebar tree in nvim)",
    handler: async (_args, ctx) => openChanged(ctx),
  });
  pi.registerShortcut("ctrl+v", {
    description: "Open files changed in a checkout",
    handler: openChanged,
  });
};
