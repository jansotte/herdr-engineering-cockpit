---
id: architecture
label: Architecture review
order: 4
description: Evaluate a design question or the current architecture; produce options and a decision record.
profiles: {"quick": {"summary": "Lead analyses and writes a short recommendation.", "gates": []}, "standard": {"summary": "Options with trade-offs, independent second opinion, human picks.", "gates": [{"id": "options", "name": "Options review", "enforced": false}]}, "thorough": {"summary": "Options, independent and security reviews, human decision before any prototype work.", "gates": [{"id": "options", "name": "Options review", "enforced": true, "before": ["developer"]}, {"id": "decision", "name": "Decision record", "enforced": false}]}}
---
## Phases
1. **Question.** State the decision to be made, constraints (performance, cost, security, team, timeline) and what is out of scope.
2. **Current state.** Map the relevant components, data flows and dependencies from the code; cite files.
3. **Options.** Two or three realistic options with trade-offs, risks, migration effort and reversibility. Recommend one and say why.
4. **Second opinion.** Standard/Thorough: an independent reviewer challenges the options (read-only). Thorough: a security reviewer too.
5. **Decision record.** After the human decides, write an ADR-style record in TASK.md (Decisions): context, decision, consequences.
6. **Prototype (optional, Thorough).** Only after the options gate: a developer in its own worktree builds a spike to test the riskiest assumption.

No production code changes unless the human asks for them.

## Completion criteria
- [ ] Question, constraints and current state are documented
- [ ] Options include trade-offs and a recommendation
- [ ] The second opinion is recorded (Standard/Thorough)
- [ ] The human's decision is captured as a decision record
