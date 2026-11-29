# Working Style

- Inspect the codebase before proposing or making changes
- Make the smallest correct change. Do not revert unrelated worktree changes
- Use read-only investigation and a written plan when asked to plan
- Verify changes with the narrowest relevant checks before reporting completion
- When explaining architecture, request paths, or multi-step flows, add a small Mermaid diagram. Skip it when a sentence or two covers it
- Describe only the end state in code, comments, commit messages, PR descriptions, and docs. When we revert or change something we introduced in this session, remove it cleanly: no comments, tests, PR bullets, or commits that mention the earlier version or justify its absence ("no special case needed", "no longer excludes X"). Reviewers never saw it. Squash our own churn on unmerged branches

# Code Preferences

- Prefer functional style over OOP
- Types > no types — let the compiler catch mistakes so we don't have to
- Push errors to compile time over runtime when possible
- Design for invariants — make invalid states unrepresentable

# Workflow

- Use `pi-subagents` with the general-purpose `delegate` agent. Put the task, scope, file permissions, and deliverable in the prompt rather than choosing a specialist role.
- Inherit the parent model by default. For quick read-only scans or mechanical work, consider `openai-codex/gpt-5.6-luna`; for difficult debugging, architecture, or high-stakes review, use `openai-codex/gpt-6.2-sol` if the parent model is lighter. Fall back to the parent model if the override is unavailable.
- Launch subagents with `async: true` by default. Use a blocking run only when the very next step cannot proceed without the result.
- Don't give subagents time limits by default. Bound the work through scope instead: a narrow task, starting files, and a concrete deliverable.
