# Pi `/rewind`

Run `/rewind` while Pi is idle. Pick a user prompt to preview the files that
would be restored to their state **before** that prompt. By default, **Rewind
files + chat** undoes the selected prompt's file changes and all later recorded
changes. It also removes the selected prompt and later messages from the active
chat and the model's context, without carrying forward a summary. Pi puts the
selected prompt's text back in an empty editor so you can revise it.

Choose **Rewind files only** to keep the chat unchanged. When no tracked files
need restoring, the action is **Rewind chat**. Files created by Pi are removed;
any directories created by `write` stay as-is. The abandoned conversation is
still accessible in `/tree`, but switching back does not redo file changes.

The journal lives in memory, not in Git or the session log. It tracks Pi's
`edit` and `write` calls, including when called by Codemode. It does not track
Bash commands, other tools, or manual edits. Rewind checks all files before
applying and refuses if a file to restore has changed since Pi wrote it, or if
it detects a change between recorded writes in the selected range. The chat
moves only after the file restore succeeds. If a file changes during the
restore or the filesystem reports an error, the command can stop partway and
will report how many files it completed. If Pi cancels the chat move after the
files are restored, you can run `/rewind` again for the same prompt.

The journal is cleared when switching branches via `/tree`, starting or
resuming another session, or reloading Pi. The active chat branch can survive
resume; its file journal cannot. The journal is bounded to 50 prompts, 1,024 writes,
and 32 MiB of original contents (`rewind.maxPrompts`, `rewind.maxWrites`,
`rewind.maxJournalBytes`). The confirmation lists 6 files per page
(`rewind.previewPageSize`). Writes that cannot be tracked safely (for
example, to a symbolic link or a file larger than 8 MiB) still run normally
but clear the journal. `rewind.enabled: false` turns the command and its
tool overrides off.
