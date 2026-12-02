// /changed: open the files this session edited or wrote. nvim shows them as a docked Snacks tree
// with a quickfix list for ]q / :cn.
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { collectChanges } from "./changes.ts";
import type { ChangedFilesConfig } from "./config.ts";
import { editorCommand, resolveEditor, runEditor } from "./editor.ts";

export const registerChanged = (pi: ExtensionAPI, config: () => ChangedFilesConfig | undefined) => {
  pi.registerCommand("changed", {
    description: "Open files changed in this session in $EDITOR (sidebar tree in nvim)",
    handler: async (_args, ctx) => {
      const options = config();
      if (!options?.enabled || ctx.mode !== "tui") return;
      if (!ctx.isIdle()) {
        ctx.ui.notify("Agent is busy; try /changed when it's idle", "warning");
        return;
      }
      const changes = collectChanges(ctx.sessionManager.getBranch(), ctx.cwd);
      if (changes.length === 0) {
        ctx.ui.notify("No files changed in this session", "info");
        return;
      }
      const { editor, nvimTreeKey } = options;
      const dir = mkdtempSync(join(tmpdir(), "pi-changed-"));
      const [cmd, args] = editorCommand(changes, dir, resolveEditor(process.env, editor), nvimTreeKey, homedir());
      try {
        const run = await ctx.ui.custom<Awaited<ReturnType<typeof runEditor>>>((tui, _theme, _kb, done) => {
          void runEditor(
            cmd,
            args,
            ctx.cwd,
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
    },
  });
};
