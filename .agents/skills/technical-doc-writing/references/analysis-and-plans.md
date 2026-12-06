# Analysis and delivery plans

## Analysis / investigation

Use this to answer a question from evidence: a benchmark, feasibility study, or gap analysis. A postmortem has an incident-specific skeleton in `adr-postmortem.md`. An analysis can end without a recommendation if it states what remains unknown and what would settle it.

### Skeleton

```
# <Question or investigation>
Purpose and scope · Status · Author(s) · Date

## Verdict / current finding
The answer, its limits, and the implication for the reader. If inconclusive,
state what is missing rather than inventing a winner.

## Question and criteria
What is being tested, against which baseline or requirements, and why.

## Method and evidence
How the evidence was collected. For benchmarks: workload, environment,
versions, measurement method, and links to reproducible artifacts.

## Findings and uncertainty
Results against the criteria, including limitations and conflicting evidence.
Distinguish observations from explanations or hypotheses.

## Implications / next experiment
What follows from the findings, or what evidence would settle the question.
Name the next step and owner, if known.
```

Keep raw logs and exploratory dead ends out of the main doc; link the artifacts. Do not turn a measurement into a broader claim than the evidence supports.

## Roadmap / delivery plan

Use this to sequence and track delivery toward an agreed goal. Link the design or proposal for architectural rationale; do not re-argue it here.

### Skeleton

```
# <Goal> — delivery plan
Purpose and scope · Status · Owner · Date

## Goal and bottlenecks
The target outcome, how success is measured, and what prevents it today.

## Phases and milestones
Phase | Deliverable / exit criterion | Dependencies | Owner | Estimate / date | Status
Define estimate units and status labels; distinguish targets from commitments.

## Milestone scope
What each milestone includes and explicitly defers.

## Risks / unresolved dependencies
What could change the sequence or timing, and what would resolve it.

## Links
Design, decisions, tracking work, and any replacement plan.
```

Make dependencies and parallel work visible. Keep milestone status current, and put a pointer to a replacement plan at the top when this one is superseded.
