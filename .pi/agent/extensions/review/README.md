# Pi Dashboard

Inspect context and cache usage, review Git changes or rendered Markdown, and send feedback to the connected Pi session.

## Start

Requires Pi 1.6.1+, Node 22.19+, and Git. Pull request reviews also require a recent `gh` CLI authenticated for the selected repository (`gh auth login`).

```sh
npm ci --omit=dev --prefix ~/.pi/agent/extensions/review
```

Put this directory at `~/.pi/agent/extensions/review` (a symlink works), then restart Pi or run `/reload`. Run `/dashboard` (or `/review`) and click **Open ↗** in the terminal status to open Review; Context is linked from its header. If your terminal does not support clickable links, run `/dashboard url` or `/review url` and open the full URL, including its `#` fragment. Keep the URL private: it grants access to the dashboard. An open tab reconnects at the same URL after `/clear` or `/new`; drafts, review messages, and content inspection reset. `/dashboard stop` closes both tabs’ listener and clears the terminal status.

## Context

- **Current occupancy** is Pi’s estimate for the selected model, separate from the input/output usage reported by earlier requests.
- **Composition** groups estimated text tokens by role. It uses the latest context observed by the running dashboard, or reconstructs from the active branch if none was observed. The context hook is before provider conversion; it is not a snapshot of the provider’s final payload.
- **Turn timeline** distinguishes first requests from follow-ups and marks model selections, compactions, and cache-warm requests. Missing counters are unknown, not zero. Cache reads report past reuse, not a promise about the next request.
- **Inspect content** is off by default. Enabling it grants that browser tab access to up to 60 bounded text previews, including tool output. Images, thinking blocks, and tool arguments are excluded. Captured previews are memory-only; Stop and session lifecycle changes clear them. The usage endpoint never includes message text.

## Review

- **Worktree:** Pick the worktree Pi started in, a linked Git worktree, or a repository discovered under Pi’s working directory. The rescan button updates the list. Markdown can also use a non-Git working directory.
- **Find files:** Browse folders in **Tree** view or switch to **List**. Use **Files** to hide or show the side panel, and **Review** to collapse the Review to Pi panel; the toggle keeps the draft count visible. **Find file** (`Ctrl`/`⌘` + `K` or `/`) searches changed files or Markdown documents in the current worktree and still works with the panel hidden. Type an abbreviation or parts of the path; use the arrow keys and Enter to open a result.
- **Code:** Choose unstaged changes (including untracked files), enter a commit ref, or enter a GitHub PR number. View unified or split diffs. Select an old or new line, or Shift-click a second line for a range.
- **Markdown:** Pick a document, select text within a rendered block, or click **+** to comment on the whole block. Fenced code blocks with a recognized language tag are syntax-highlighted. Switch to **Source** to see the Markdown as written. The page URL records the worktree and open document (`?<folder>&ws=<worktree>&md=<path>`), so a reload or copied link reopens it, and each worktree reopens in the mode and document it was last viewed in.
- **Wrap lines:** On by default in both diff layouts, Markdown source, and rendered code blocks. Uncheck it to scroll long lines horizontally.
- **Text size:** Choose **Small**, **Default**, **Large**, or **Extra large** for diffs and Markdown (rendered and source). The browser remembers text size and line wrapping for the current review URL.
- **Ask Pi** sends a question immediately or queues it if Pi is busy. **Submit review** collects the target’s drafts and an optional overall note into one message. Replies appear under **View conversation** and in the terminal. Nothing is posted to GitHub.
- **Refresh** loads a fresh snapshot. If an anchor changed, reattach it to a new excerpt or remove the draft. Drafts survive a browser reload or close and last until the review server stops or the Pi session ends.

The server listens on loopback only. If a port forwarder such as Rex opens the review on a different localhost port, keep the original `#` fragment in the forwarded URL. Each response closes its connection, so a forwarder never reuses a socket the server has dropped. Every request has a 15-second deadline; reads retry once, and anything still stalled shows an error instead of loading forever. The browser reads review data and saves drafts; only Pi, acting on your submitted instructions, can edit project files. Binary files and large or unavailable patches are labeled rather than rendered.

## Appearance

The review interface defaults to **Catppuccin Mocha**. Markdown previews default to **Cursor Light Modern**, with a white page, neutral grays, and blue links. Use the sun icon to choose either theme independently, or select **Match UI** for Markdown. Choices, the file view, and panel visibility are remembered in the browser for the current review URL. New review servers start with your Pi defaults.

Set defaults in Pi’s `settings.json`, for example:

```json
{
  "review": {
    "theme": "mocha",
    "markdownTheme": "paper"
  }
}
```

- `theme`: `mocha` (default), `graphite`, `paper`, or `system`.
- `markdownTheme`: `cursor` (default), `inherit`, `graphite`, `mocha`, or `paper`.

## Checks

```sh
npm ci
npm test
```

Tests use local Git repositories and an offline `gh` fixture.
