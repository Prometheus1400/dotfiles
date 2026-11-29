import {
  createEditToolDefinition,
  createWriteToolDefinition,
  withFileMutationQueue,
  type ExtensionAPI,
  type ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, truncateToWidth } from '@earendil-works/pi-tui';
import { constants } from 'node:fs';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { canRestore, canonicalPath, hash, restoreFile, takeSnapshot } from './files.ts';
import { createJournal, matches, type RewindChoice, type Snapshot } from './journal.ts';

const clean = (text: string): string => stripTerminalSequences(text).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const fileCount = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;
const pathLabel = (cwd: string, path: string): string => {
  const rel = relative(cwd, path);
  return clean(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? path : rel);
};

const confirmRewind = async ({ bookmark, files }: RewindChoice, canRewindChat: boolean, cwd: string,
  ctx: ExtensionContext): Promise<'both' | 'files' | 'back' | undefined> => {
  const pageSize = 6;
  const pages = Math.ceil(files.length / pageSize);
  const both = files.length ? 'Rewind files + chat' : 'Rewind chat';
  const filesOnly = 'Rewind files only';
  let page = 0;
  while (true) {
    const rows = files.slice(page * pageSize, (page + 1) * pageSize)
      .map(({ before, path }) => `${before ? 'Restore' : 'Remove'} · ${pathLabel(cwd, path)}`);
    const action = await ctx.ui.select([
      `Rewind to before #${bookmark.id} · ${bookmark.label}?`,
      ...(canRewindChat ? ['Chat rewind returns this prompt to the editor. The old branch stays in /tree.'] : []),
      files.length ? `${fileCount(files.length)} to undo${pages > 1 ? ` · page ${page + 1}/${pages}` : ''}` : 'No tracked file changes to undo.',
      ...rows,
    ].join('\n'), [
      ...(canRewindChat ? [both] : ['Cancel']),
      ...(files.length ? [filesOnly] : []),
      ...(page < pages - 1 ? ['Next files'] : []),
      ...(page > 0 ? ['Previous files'] : []),
      'Back to prompts',
      ...(canRewindChat ? ['Cancel'] : []),
    ]);
    if (action === 'Next files') page++;
    else if (action === 'Previous files') page--;
    else if (action === both) return 'both';
    else if (action === filesOnly) return 'files';
    else return action === 'Back to prompts' ? 'back' : undefined;
  }
};

type TreeMove = {
  from: string | null;
  to: string | null;
  choice: RewindChoice;
  revision: number;
  completed: boolean;
};
const BRANCH_ANCHOR = 'local-rewind-anchor';

export default function (pi: ExtensionAPI) {
  const journal = createJournal();
  let commandOpen = false;
  let treeMove: TreeMove | undefined;

  pi.on('session_start', () => journal.reset());
  pi.on('session_shutdown', () => journal.reset());
  pi.on('session_tree', ({ oldLeafId, newLeafId }) => {
    if (treeMove && !treeMove.completed && treeMove.from === oldLeafId && treeMove.to === newLeafId) {
      treeMove.completed = true;
      if (treeMove.revision === journal.revision) journal.forget(treeMove.choice.bookmark);
      else journal.reset('Rewind history was cleared when the conversation changed');
    } else if (oldLeafId !== newLeafId) {
      journal.reset('Rewind history was cleared when switching conversation branches');
    }
  });
  pi.on('message_start', ({ message }) => {
    if (message.role !== 'user') return;
    const prompt = typeof message.content === 'string'
      ? message.content
      : message.content.flatMap((block) => block.type === 'text' ? [block.text] : []).join(' ');
    journal.bookmark(truncateToWidth(clean(prompt) || '(image prompt)', 76), message);
  });

  // Pi supplies the resolved path and already holds its per-file mutation queue here.
  const write = async (path: string, content: string): Promise<void> => {
    if (!journal.active) return writeFile(path, content, 'utf8');
    const generation = journal.generation;
    let target = path;
    let before: Snapshot | null | undefined;
    try {
      target = await canonicalPath(path);
      before = await takeSnapshot(target);
    } catch {
      // Untrackable paths retain the normal tool behavior, but break the rewind history.
    }
    let succeeded = false;
    try {
      await writeFile(path, content, 'utf8');
      succeeded = true;
    } finally {
      if (generation === journal.generation) {
        try {
          if (before === undefined || await canonicalPath(path) !== target) {
            throw new Error('Original file could not be tracked');
          }
          const after = await takeSnapshot(target);
          if (!matches(before, after)) {
            if (!succeeded || !after || after.hash !== hash(content) || (before && before.mode !== after.mode)) {
              throw new Error('Unexpected file state after the write');
            }
            const { hash: digest, mode } = after;
            journal.record({ path: target, before, after: { hash: digest, mode } });
          }
        } catch {
          if (generation === journal.generation) journal.reset(`Rewind history was cleared: could not track ${clean(path)}`);
        }
      }
    }
  };

  // Let Pi's built-in tool selection decide whether each override is active.
  pi.registerTool({
    ...createEditToolDefinition(process.cwd(), { operations: {
      access: (path) => access(path, constants.R_OK | constants.W_OK),
      readFile,
      writeFile: write,
    } }),
    defaultActive: false,
  });
  pi.registerTool({
    ...createWriteToolDefinition(process.cwd(), { operations: {
      mkdir: async (dir) => { await mkdir(dir, { recursive: true }); },
      writeFile: write,
    } }),
    defaultActive: false,
  });

  pi.registerCommand('rewind', {
    description: 'Rewind files and chat, or files only, to before a user prompt',
    handler: async (_args, ctx) => {
      if (!ctx.hasUI || commandOpen) return;
      if (!ctx.isIdle()) {
        ctx.ui.notify('Rewind is available when the agent is idle', 'warning');
        return;
      }
      // Pi persists each delivered user message after its message hooks, using the same object.
      const entries = new Map(ctx.sessionManager.getBranch().flatMap((entry) =>
        entry.type === 'message' && entry.message.role === 'user' ? [[entry.message, entry] as const] : []));
      const choices = journal.choices().map((choice) => ({ choice, entry: entries.get(choice.bookmark.prompt) }))
        .filter(({ choice, entry }) => choice.files.length > 0 || entry);
      if (!choices.length) {
        ctx.ui.notify(journal.notice ?? 'No prompts to rewind in this session', 'info');
        return;
      }
      const revision = journal.revision;
      const stillCurrent = () => ctx.isIdle() && revision === journal.revision;
      const labels = choices.map(({ choice: { bookmark, files } }) => `#${bookmark.id} · ${bookmark.label} · ${fileCount(files.length)}`);
      commandOpen = true;
      try {
        const cwd = await realpath(ctx.cwd).catch(() => ctx.cwd);
        let conflict: string | undefined;
        while (stillCurrent()) {
          const selected = await ctx.ui.select(['Rewind to before…', conflict].filter(Boolean).join('\n'), labels);
          if (!selected) return;
          const picked = choices[labels.indexOf(selected)];
          if (!picked) return;
          const { choice, entry } = picked;
          conflict = undefined;
          if (choice.gap) {
            conflict = `Rewind blocked · ${pathLabel(cwd, choice.gap)} changed between Pi writes`;
            continue;
          }
          const scope = await confirmRewind(choice, !!entry, cwd, ctx);
          if (scope === 'back') continue;
          if (!scope) return;

          for (const file of choice.files) {
            if (!await canRestore(file)) {
              conflict = `Rewind blocked · ${pathLabel(cwd, file.path)} changed or cannot be restored`;
              break;
            }
          }
          if (conflict) continue;
          if (!stillCurrent()) break;

          let restored = 0;
          for (const file of choice.files) {
            try {
              await withFileMutationQueue(file.path, () => restoreFile(file, stillCurrent));
              restored++;
            } catch {
              if (revision === journal.revision) journal.reset('Rewind history was cleared after an interrupted restore');
              ctx.ui.notify(`Rewind stopped at ${pathLabel(cwd, file.path)} · ${restored}/${choice.files.length} files completed; chat unchanged`, 'error');
              return;
            }
          }
          if (!stillCurrent()) {
            ctx.ui.notify(`Rewind history changed · ${fileCount(restored)} restored; chat unchanged`, 'warning');
            return;
          }
          journal.commit(choice);
          if (scope === 'files' || !entry) {
            ctx.ui.notify(`Rewound ${fileCount(restored)} · chat unchanged`, 'info');
            return;
          }

          let moved = false;
          try {
            if (ctx.sessionManager.getLeafId() === entry.id) {
              // Pi treats navigating to the current leaf as a no-op, even if it's a user prompt.
              pi.appendEntry(BRANCH_ANCHOR);
            }
            treeMove = { from: ctx.sessionManager.getLeafId(), to: entry.parentId, choice,
              revision: journal.revision, completed: false };
            const result = await ctx.navigateTree(entry.id, { summarize: false });
            moved = !result.cancelled && treeMove.completed;
          } catch (error) {
            moved = treeMove?.completed ?? false;
            ctx.ui.notify(`Chat rewind ${moved ? 'could not refresh the view' : 'failed'} · ${clean(String(error))}`, 'error');
          } finally {
            treeMove = undefined;
          }
          if (!moved) {
            ctx.ui.notify(restored ? `Rewound ${fileCount(restored)} · chat unchanged; try this prompt again` : 'Chat rewind did not complete', 'warning');
            return;
          }
          try {
            // Persist only the branch position, without adding any chat or journal data.
            pi.appendEntry(BRANCH_ANCHOR);
          } catch {
            ctx.ui.notify('Chat rewound, but the branch position could not be saved', 'warning');
          }
          ctx.ui.notify(restored ? `Rewound ${fileCount(restored)} + chat` : 'Chat rewound', 'info');
          return;
        }
        ctx.ui.notify('Rewind history changed; try /rewind again', 'warning');
      } finally {
        commandOpen = false;
      }
    },
  });
}
