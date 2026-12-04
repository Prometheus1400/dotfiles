# Session PRs

Tracks pull requests for a Pi session through a `pr` tool the agent calls, shows them in a quiet widget, and tells the agent when one needs attention. Rows look like `PR · owner/repo#42 ↗ · → feature/parent · open · CI passed · approved · Title`. The arrow points to the PR's base branch. When GitHub reports a review decision, the row shows `approved`, `review required`, or `changes requested`. An approved PR that GitHub still won't merge after CI passed (usually a missing required or code-owner review) shows `approved, merge blocked`. On narrow terminals the base branch takes space before the title, but the clickable PR number and status take priority.

## `pr` tool

| Call                              | Effect                                                                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `pr({ action: "track", url })`    | Verifies the PR with `gh pr view`, starts tracking it, returns its status. `url` is `https://host/owner/repo/pull/N` or `owner/repo#N`. |
| `pr({ action: "untrack", url })`  | Stops tracking and removes the row.                                                                                                     |
| `pr({ action: "refresh", url? })` | Fetches state, CI and review status for one tracked PR, or all of them.                                                                 |

The tool description and prompt guidelines tell the agent to track right after creating or being handed a PR, and to untrack once it is merged or closed. As a safety net, a successful bash call running `gh pr create` whose output contains a PR URL is tracked automatically.

## Status messages

Open PRs (and PRs of unknown state) are polled once a minute in the terminal, on session start, and when navigating `/tree`. Merged and closed PRs are not polled. A `session-prs.status.v1` message is queued for the next turn (it never starts a turn on its own) when a PR is merged or closed. The message tells the agent to call `pr untrack`, and each is sent once per session, including across reloads. CI and review changes only update the widget.

In the transcript it renders as a Quiet Transcript notice, `▸ pr · merged · owner/repo#42 · Title`, and expanding it shows the URL. The agent receives the full text.

If GitHub is unreachable the widget keeps its last known status.

Other extensions can emit `session-prs:v1:snapshot` with `{ reply(rows) { … } }`. The provider calls `reply` synchronously with the active session’s tracked PR URLs and any cached state, CI outcome, and review decision. It doesn’t fetch or change anything. The row types are in [`snapshot.ts`](snapshot.ts).

## `/prs`

- `/prs` or `/prs refresh` fetches current status for every tracked PR.
- `/prs clear` dismisses the widget on the current session branch without touching the conversation or GitHub. The dismissal survives reload and resume; new `track` calls bring PRs back.

Tracking lives in session entries (`session-prs.track.v1`, `session-prs.untrack.v1`, `session-prs.cleared.v1`), so it follows the session branch through `/tree` and resume. Only PR URLs are stored, not fetched metadata. `gh` must be authenticated for the PR's host.

Tests: `node --test .pi/tests/session-prs*.test.mjs` from the dotfiles root, with `@earendil-works/pi-tui`, `@earendil-works/pi-ai` and `typebox` resolvable by Node (for example a temporary `node_modules` symlink to Pi's). Tests use a fake `gh`.
