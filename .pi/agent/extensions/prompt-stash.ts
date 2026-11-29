import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";

const key = "prompt-stash";
const shortcut = "ctrl+shift+s";
const commands = ["pop", "clear"] as const;

type DraftFile = { dir: string; name: string };

const draftFile = (ctx: ExtensionContext): DraftFile | undefined => {
  const session = ctx.sessionManager.getSessionFile();
  if (!session) return undefined;
  const id = createHash("sha256").update(session).digest("hex");
  return { dir: join(getAgentDir(), "drafts"), name: id };
};

const readDraft = (file: DraftFile): string | undefined => {
  try {
    return readFileSync(join(file.dir, file.name), "utf8") || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
};

const saveDraft = (file: DraftFile, text: string | undefined) => {
  const path = join(file.dir, file.name);
  if (text === undefined) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(file.dir, { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
};

export default function promptStash(pi: ExtensionAPI) {
  let memoryDraft: string | undefined;
  const get = (ctx: ExtensionContext) => {
    const file = draftFile(ctx);
    return file ? readDraft(file) : memoryDraft;
  };
  const set = (ctx: ExtensionContext, text: string | undefined) => {
    const file = draftFile(ctx);
    if (file) saveDraft(file, text);
    else memoryDraft = text;
  };
  const setActivity = (ctx: ExtensionContext, draft: string | undefined) => {
    if (draft === undefined) {
      ctx.ui.setStatus(key, undefined);
      return;
    }
    const preview = truncateToWidth(stripTerminalSequences(draft).replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim(), 96);
    const theme = ctx.ui.theme;
    ctx.ui.setStatus(key, theme.fg("accent", "stash") + theme.fg("muted", ` · ${preview || "/stash pop"}`));
  };
  const run = (ctx: ExtensionContext, action: "toggle" | (typeof commands)[number]) => {
    if (ctx.mode !== "tui") return;
    try {
      const stashed = get(ctx);
      if (action === "clear") {
        if (stashed !== undefined) set(ctx, undefined);
        setActivity(ctx, undefined);
        return;
      }
      const editor = ctx.ui.getEditorText();
      const draft = editor.trim() ? editor : undefined;
      if (stashed === undefined && (action === "pop" || draft === undefined)) return;
      set(ctx, draft);
      ctx.ui.setEditorText(stashed ?? "");
      setActivity(ctx, draft);
    } catch {
      ctx.ui.notify("Could not access the prompt stash", "error");
    }
  };

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    memoryDraft = undefined;
    try {
      setActivity(ctx, get(ctx));
    } catch {
      ctx.ui.notify("Could not read the prompt stash", "error");
    }
  });
  pi.registerShortcut(shortcut, {
    description: "Stash, restore, or swap the prompt draft",
    handler: async (ctx) => run(ctx, "toggle"),
  });
  pi.registerCommand("stash", {
    description: "Restore or clear a stashed prompt draft",
    getArgumentCompletions: (prefix) => commands.filter((cmd) => cmd.startsWith(prefix.trimStart())).map((cmd) => ({ value: cmd, label: cmd })),
    handler: async (args, ctx) => {
      const action = args.trim();
      if (action === "pop" || action === "clear") run(ctx, action);
      else if (ctx.mode === "tui") ctx.ui.notify("Usage: /stash pop or /stash clear", "info");
    },
  });
}
