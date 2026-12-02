// /rewind: journal Pi's edit and write calls, then restore files and optionally the chat.
import {
  createEditToolDefinition,
  createWriteToolDefinition,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { UserMessage } from "@earendil-works/pi-ai";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { constants } from "node:fs";
import { access, mkdir, readFile, realpath } from "node:fs/promises";
import { createJournal, type Journal, type RewindChoice } from "./journal.ts";
import { trackedWrite } from "./recorder.ts";
import { canRestore } from "./rewind-files.ts";
import { confirmRewind, fileCountLabel, pathLabel, restoreChoice } from "./restore.ts";
import { inline, textOf } from "../lib/text.ts";
import type { RewindConfig } from "./config.ts";

const BRANCH_ANCHOR = "local-rewind-anchor";

type UserEntry = { readonly id: string; readonly parentId: string | null; readonly message: UserMessage };

const isUserEntry = (entry: SessionEntry): entry is SessionEntry & UserEntry => entry.type === "message" && entry.message.role === "user";

const userEntries = (branch: readonly SessionEntry[]): Map<UserMessage, UserEntry> => {
  const entries = new Map<UserMessage, UserEntry>();
  for (const entry of branch) if (isUserEntry(entry)) entries.set(entry.message, entry);
  return entries;
};

type TreeMove = {
  from: string | null;
  to: string | null;
  choice: RewindChoice;
  revision: number;
  completed: boolean;
};

const registerTools = (pi: ExtensionAPI, journal: Journal, enabled: () => boolean) => {
  const write = trackedWrite(journal, enabled);
  // Pi's built-in tool selection decides whether each override is active.
  pi.registerTool({
    ...createEditToolDefinition(process.cwd(), {
      operations: {
        access: path => access(path, constants.R_OK | constants.W_OK),
        readFile,
        writeFile: write,
      },
    }),
    defaultActive: false,
  });
  pi.registerTool({
    ...createWriteToolDefinition(process.cwd(), {
      operations: {
        mkdir: async dir => {
          await mkdir(dir, { recursive: true });
        },
        writeFile: write,
      },
    }),
    defaultActive: false,
  });
};

const bindJournal = (pi: ExtensionAPI, journal: Journal, enabled: () => boolean) => {
  let treeMove: TreeMove | undefined;
  // startup and resume open a session; new and fork replace one. reload keeps this runtime's journal,
  // and a repeated start of the same session (a late bind) keeps what it already recorded.
  pi.on("session_start", (event, ctx) => {
    const file = ctx.sessionManager.getSessionFile();
    const replaced = event.previousSessionFile !== undefined && file !== undefined && event.previousSessionFile !== file;
    if (event.reason === "startup" || event.reason === "resume" || replaced) {
      journal.reset();
    }
  });
  pi.on("session_shutdown", event => {
    if (event.reason !== "reload") journal.reset();
  });
  pi.on("session_tree", ({ oldLeafId, newLeafId }) => {
    if (treeMove && !treeMove.completed && treeMove.from === oldLeafId && treeMove.to === newLeafId) {
      treeMove.completed = true;
      if (treeMove.revision === journal.revision) journal.forget(treeMove.choice.bookmark);
      else journal.reset("Rewind history was cleared when the conversation changed");
    } else if (oldLeafId !== newLeafId) {
      journal.reset("Rewind history was cleared when switching conversation branches");
    }
  });
  pi.on("message_start", ({ message }) => {
    if (message.role !== "user" || !enabled()) return;
    journal.bookmark(truncateToWidth(inline(textOf(message.content, " ")) || "(image prompt)", 76), message);
  });
  return {
    takeMove(): TreeMove | undefined {
      const move = treeMove;
      treeMove = undefined;
      return move;
    },
    arm(move: TreeMove) {
      treeMove = move;
    },
  };
};

const journalLimits = (options: RewindConfig | undefined) => ({
  bytes: options?.maxJournalBytes ?? 32 * 1024 * 1024,
  writes: options?.maxWrites ?? 1024,
  prompts: options?.maxPrompts ?? 50,
});

export const registerRewind = (pi: ExtensionAPI, config: () => RewindConfig | undefined) => {
  // Limits are read on each prune, so a session that starts after load still applies its settings.
  const journal = createJournal(() => journalLimits(config()));
  const enabled = () => config()?.enabled !== false;
  let commandOpen = false;
  const moves = bindJournal(pi, journal, enabled);
  registerTools(pi, journal, enabled);

  pi.registerCommand("rewind", {
    description: "Rewind files and chat, or files only, to before a user prompt",
    handler: async (_args, ctx) => {
      if (!enabled() || !ctx.hasUI || commandOpen) return;
      if (!ctx.isIdle()) {
        ctx.ui.notify("Rewind is available when the agent is idle", "warning");
        return;
      }
      // Pi persists each delivered user message after its message hooks, using the same object.
      const entries = userEntries(ctx.sessionManager.getBranch());
      const choices = journal
        .choices()
        .map(choice => ({ choice, entry: entries.get(choice.bookmark.prompt) }))
        .filter(({ choice, entry }) => choice.files.length > 0 || entry);
      if (!choices.length) {
        ctx.ui.notify(journal.notice ?? "No prompts to rewind in this session", "info");
        return;
      }
      const revision = journal.revision;
      const stillCurrent = () => ctx.isIdle() && revision === journal.revision;
      const labels = choices.map(
        ({ choice: { bookmark, files } }) => `#${bookmark.id} · ${bookmark.label} · ${fileCountLabel(files.length)}`,
      );
      commandOpen = true;
      try {
        await runRewind(pi, ctx, journal, choices, labels, revision, stillCurrent, config()?.previewPageSize ?? 6, moves);
      } finally {
        commandOpen = false;
      }
    },
  });
};

type Choice = { readonly choice: RewindChoice; readonly entry: UserEntry | undefined };

const runRewind = async (
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  journal: Journal,
  choices: readonly Choice[],
  labels: readonly string[],
  revision: number,
  stillCurrent: () => boolean,
  pageSize: number,
  moves: { arm(move: TreeMove): void; takeMove(): TreeMove | undefined },
) => {
  const cwd = await realpath(ctx.cwd).catch(() => ctx.cwd);
  let conflict: string | undefined;
  while (stillCurrent()) {
    const selected = await ctx.ui.select(["Rewind to before…", conflict].filter(Boolean).join("\n"), [...labels]);
    if (!selected) return;
    const picked = choices[labels.indexOf(selected)];
    if (!picked) return;
    const { choice, entry } = picked;
    conflict = undefined;
    if (choice.gap) {
      conflict = `Rewind blocked · ${pathLabel(cwd, choice.gap)} changed between Pi writes`;
      continue;
    }
    const scope = await confirmRewind(choice, !!entry, cwd, pageSize, ctx);
    if (scope === "back") continue;
    if (!scope) return;

    for (const file of choice.files) {
      if (!(await canRestore(file))) {
        conflict = `Rewind blocked · ${pathLabel(cwd, file.path)} changed or cannot be restored`;
        break;
      }
    }
    if (conflict) continue;
    if (!stillCurrent()) break;

    const restored = await restoreChoice(choice, journal, revision, stillCurrent);
    if (!restored.ok) {
      ctx.ui.notify(
        `Rewind stopped at ${pathLabel(cwd, restored.path)} · ${restored.restored}/${choice.files.length} files completed; chat unchanged`,
        "error",
      );
      return;
    }
    if (!stillCurrent()) {
      ctx.ui.notify(`Rewind history changed · ${fileCountLabel(restored.restored)} restored; chat unchanged`, "warning");
      return;
    }
    journal.commit(choice);
    if (scope === "files" || !entry) {
      ctx.ui.notify(`Rewound ${fileCountLabel(restored.restored)} · chat unchanged`, "info");
      return;
    }
    await rewindChat(pi, ctx, entry, choice, journal, restored.restored, moves);
    return;
  }
  ctx.ui.notify("Rewind history changed; try /rewind again", "warning");
};

const rewindChat = async (
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  entry: UserEntry,
  choice: RewindChoice,
  journal: Journal,
  restored: number,
  moves: { arm(move: TreeMove): void; takeMove(): TreeMove | undefined },
) => {
  let moved = false;
  try {
    if (ctx.sessionManager.getLeafId() === entry.id) {
      // Pi treats navigating to the current leaf as a no-op, even if it's a user prompt.
      pi.appendEntry(BRANCH_ANCHOR);
    }
    moves.arm({ from: ctx.sessionManager.getLeafId(), to: entry.parentId, choice, revision: journal.revision, completed: false });
    const result = await ctx.navigateTree(entry.id, { summarize: false });
    moved = !result.cancelled && (moves.takeMove()?.completed ?? false);
  } catch (error) {
    moved = moves.takeMove()?.completed ?? false;
    ctx.ui.notify(`Chat rewind ${moved ? "could not refresh the view" : "failed"} · ${inline(String(error))}`, "error");
  }
  if (!moved) {
    ctx.ui.notify(
      restored ? `Rewound ${fileCountLabel(restored)} · chat unchanged; try this prompt again` : "Chat rewind did not complete",
      "warning",
    );
    return;
  }
  try {
    // Persist only the branch position, without adding any chat or journal data.
    pi.appendEntry(BRANCH_ANCHOR);
  } catch {
    ctx.ui.notify("Chat rewound, but the branch position could not be saved", "warning");
  }
  ctx.ui.notify(restored ? `Rewound ${fileCountLabel(restored)} + chat` : "Chat rewound", "info");
};
