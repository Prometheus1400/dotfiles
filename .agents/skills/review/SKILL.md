---
name: review
description: User-invoked scope review of an implemented patch for unnecessary changes.
disable-model-invocation: true
---

# Review

Run this workflow only when explicitly invoked by the user. It runs one scope review, not a general code review, and does not apply fixes.

1. Identify the original request and explicit constraints, the worktree, and the intended comparison base. For a stacked PR, use its immediate parent branch, not the trunk. If intent or target is ambiguous, ask rather than guessing.
2. Review the full patch relative to that base, not just the latest commit. For local work, include committed and uncommitted changes in the patch and name any task-owned untracked files. Leave unrelated local changes out; if they overlap and can't be separated, flag that before reviewing. Honor an explicitly supplied commit range or path restriction.
3. Launch one background `subagent` with `definition: "scope-reviewer"`, `label: "Scope review"`, and the target `cwd`. Use the configured subagent model. Pass the original request, constraints, and exact diff range or commands (including any relevant untracked paths). Don't pre-label changes as necessary or pass the implementer's rationale as a requirement.
4. When it returns, check the findings against the original request and report the proposed cuts or decisions. Make no edits unless the user asks. If the specialist is unavailable, say so rather than substituting a broad review.
