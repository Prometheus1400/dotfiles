---
name: retrospect
description: Review the current agent session for avoidable rework, missed decisions, and useful practices to keep. Use when asked for a session retrospective or how to improve the agent's workflow after a task.
---

# Retrospect

Review the current session by default. If the user names a task or a range, stick to it. The goal is to prevent a repeat, not to recap everything that happened. Do not change files, rules, skills, or tools unless the user explicitly approves the change.

1. Reconstruct what was requested, what the agent knew at each key decision, and what happened. Use the conversation first. If compressed history matters, retrieve only the relevant turns; check a diff, review comment, or tool result when it could change the conclusion. Say when the evidence is missing. A later preference is not a requirement the agent could have known earlier.
2. Pick up to three issues with concrete consequences, such as a rewrite, an unnecessary diff, a missed check, or a decision made without the user. For each, name the earliest point at which a different action would have helped. Distinguish a repeated pattern from a one-off. Mention a practice worth keeping if it helped.
3. Propose the smallest intervention that would have helped at that point. Check for an existing rule, skill, or tool before suggesting a new one. Choose based on the failure:
   - A durable preference or scope boundary belongs in the nearest applicable `AGENTS.md`. Suggest exact wording and when the agent should stop or ask.
   - A recurring workflow belongs in a skill. Describe its trigger, steps, and when to stop.
   - A check that benefits from independent judgment may warrant a narrowly scoped, read-only subagent. Specify when it runs, its inputs, what it ignores, and what it reports. For unnecessary changes, start with `/skill:review` rather than inventing another reviewer.
   - A mechanical check may belong in an existing test or lint step. For an isolated miss with no useful general rule, recommend no configuration change.
4. Give each recommendation a cheap way to check whether it works. For a proposed reviewer, suggest a blind test on an earlier diff: give it the original request and full patch against the right base, without telling it the expected finding. Compare what it flags with the known issue. If it raises a decision instead of a cut, judge whether that is appropriate rather than treating it as a miss.

Report the evidence, the consequence, and the proposed change together. Separate what you verified from what you infer, and distinguish suggested improvements from changes already in place. If there is no durable lesson, say so.
