# Session PR receipts (v1)

A quiet widget for confirmed `gh pr create`, comment, title/body edit, and merge invocations executed in this Pi session, including PRs created elsewhere. Rows look like `PR · owner/repo#42 ↗ · open · CI passed · Title`. On narrow terminals the title and secondary details give way to the clickable PR number. Status refreshes after a tracked action, on session start, and when navigating `/tree`. In the terminal, open PRs and PRs whose state is not yet known are checked once a minute; merged and closed PRs are not polled. The widget keeps its last known status if GitHub is unreachable.

- `/prs` or `/prs refresh` fetches current status for every tracked PR, including closed or merged ones.
- `/prs clear` dismisses the widget on the current session branch without touching the conversation or GitHub. The dismissal survives reload and resume. Navigating to an earlier point or another branch can show that branch’s PRs. New tracked actions can bring PRs back.

Type `/prs ` (with a trailing space) or press Tab after completing the command name to see both subcommands. The session stores PR URLs and dismissal markers, not fetched metadata.

## Activation

Load the whole `session-prs` extension directory, including `activate.sh` and `bin/gh`. For example, install or symlink it as `~/.pi/agent/extensions/session-prs`, or load it using Pi's `extensions` setting. Then opt in by adding this to your agent-directory `settings.json` or a trusted project's `.pi/settings.json`:

```json
{
  "shellCommandPrefix": "case \"${PI_SESSION_PRS_BIN:-}\" in /*) if [ -f \"$PI_SESSION_PRS_BIN/../activate.sh\" ] && [ -r \"$PI_SESSION_PRS_BIN/../activate.sh\" ]; then . \"$PI_SESSION_PRS_BIN/../activate.sh\"; fi;; esac"
}
```

The extension supplies the path to its own files when the session starts. The prefix sources the script in Pi's command shell, with no extra install link or working-directory dependency. If the extension is not loaded or the script is unavailable, the prefix quietly does nothing. This checkout's settings already opt in using the existing extension and settings symlinks.

Pi uses a trusted project's `shellCommandPrefix` instead of the user value. If you already use a prefix, append the activation line to it with a newline (`\n` in JSON). To disable capture, remove the activation line (or override it in project settings); to uninstall, also remove the extension. Run `/reload` or restart Pi after changing settings. Keeping this explicit opt-in lets Pi use the same setup for both shell entry points without a tool override or a competing `user_bash` handler.

## Coverage and constraints

* Intercepts ordinary PATH-resolved `gh pr` executables in Pi's local built-in bash tool and local `!`/`!!` commands. It does not override tools or intercept `user_bash`; the shell guard continues to run first. Remote or custom operations, absolute paths, aliases/functions, and changed PATH may bypass it. When this prefix runs with an inherited receipt destination from another Pi process, it removes the inherited shim from PATH and clears the receipt variables because the shell's parent PID does not match. A nested Pi that loads the extension and opts in can capture to its own session. A nested execution path that skips this prefix is outside that check.
* Create requires a successful command whose entire trimmed stdout is one HTTPS PR URL. A new comment requires a successful command whose entire trimmed stdout is one PR URL ending in `#issuecomment-N`; edit-last and delete-last are skipped. Both skip browser/help/dry-run and TTY output. `-R`/`--repo` and `GH_HOST` are passed unchanged. Ambiguous, differently formatted, or unavailable output is missed.
* Edit supports only explicit PR URLs, or PR numbers with `-R`/`--repo [HOST/]OWNER/REPO`, and title/body flags (`--title`, `-t`, `--body`, `-b`). It compares the specified fields via `gh pr view` before and after, requiring the changed field to equal the requested value. File bodies, branch or implicit targets, combined short flags and all other edit flags are skipped. Merge supports explicit targets in the same formats, with basic merge strategy/delete-branch/admin flags, and requires an `OPEN` to `MERGED` transition. Auto/queued merges and other flags are skipped. Review is not tracked. Failed commands, failed verification, unknown fields or flags, and no-op edits produce no receipt. The two snapshots cannot rule out a concurrent actor independently making the exact same field change or merge between them.
* For eligible non-TTY creates and comments, stdout is streamed through a bounded (4 KiB) in-memory observer; stdin and stderr are inherited and stdout bytes and exit status are forwarded. Because the real process sees a pipe instead of the original stdout descriptor, programs can observe descriptor type/backpressure differences (and unusual signal or broken-pipe behavior may differ). TTY stdout bypasses observation. Edit and merge use inherited I/O, with separate silent, bounded metadata queries. The shim removes its own directory from its child's PATH to avoid recursion.
* Only a confirmed PR URL is written to a private temporary session directory; command lines, bodies, tokens, and captured output are not persisted. Edit snapshots and requested values exist only in memory. Failed verification skips the receipt; failed display-metadata lookup leaves a link-only receipt. Neither affects the shell command result. Session entries persist under Pi's normal rules: a brand-new session containing only shell commands is not flushed to disk by Pi until a user or assistant conversation message exists.
* A hard crash or session transition while a command is still running can lose an unconsumed receipt; this is intentionally best effort and does not change the command result. Simultaneous touches completed in the same millisecond have unspecified relative order.

Tests: run `node --test .pi/tests/session-prs*.test.mjs` from the dotfiles root with `@earendil-works/pi-tui` available to Node (use the version matching your Pi installation). Tests use a fake `gh`; no GitHub mutations are performed.
