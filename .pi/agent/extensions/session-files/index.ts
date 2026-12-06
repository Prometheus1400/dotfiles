import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { run } from "../lib/exec.ts";
import { readChangedFiles } from "./config.ts";

async function runLazygit(cwd: string): Promise<string | undefined> {
  try {
    // Give LazyGit the foreground TTY; it manages its own alternate screen.
    const child = spawn("bash", ["-m", "-c", "lazygit; exit $?"], { cwd, stdio: "inherit" });
    const [code, signal] = await once(child, "exit");
    if (code === 127) return "lazygit not found on PATH";
    if (code !== 0) return `lazygit exited (${signal ?? code})`;
  } catch (error) {
    return `Failed to launch lazygit: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export default function (pi: ExtensionAPI) {
  let { enabled } = readChangedFiles(pi);
  pi.on("session_start", (_event, ctx) => {
    ({ enabled } = readChangedFiles(pi, ctx));
  });
  if (!enabled) return;

  let running = false;
  const openChanged = async (ctx: ExtensionContext) => {
    if (!enabled || running || ctx.mode !== "tui") return;
    if (!ctx.isIdle()) {
      ctx.ui.notify("Agent is busy; try /changed when it's idle", "warning");
      return;
    }
    running = true;
    try {
      const inside = await run("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ctx.cwd, timeoutMs: 10_000 }).catch(() => "");
      if (inside.trim() !== "true") {
        ctx.ui.notify("/changed requires a Git worktree", "warning");
        return;
      }
      const error = await ctx.ui.custom<string | undefined>((tui, _theme, _kb, done) => {
        tui.stop({ preserveScreen: true });
        void runLazygit(ctx.cwd).then(error => {
          tui.start();
          done(error);
          if (error) tui.requestRender(true);
        });
        return { render: () => [], invalidate: () => {} };
      });
      if (error) ctx.ui.notify(error, "error");
    } finally {
      running = false;
    }
  };

  const description = "Open the current Git worktree in LazyGit";
  pi.registerCommand("changed", { description, handler: async (_args, ctx) => openChanged(ctx) });
  pi.registerShortcut("ctrl+v", { description, handler: openChanged });
}
