---
id: feature
label: Feature development
order: 1
description: From request to a reviewed, tested change on a branch.
profiles: {"quick": {"summary": "Lead implements (or one developer), runs the relevant tests.", "gates": []}, "standard": {"summary": "Plan, developer in a worktree, tests, independent review.", "gates": [{"id": "plan", "name": "Plan approval", "enforced": true, "before": ["developer", "qa"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}, "thorough": {"summary": "Plan, parallel developers, QA, security and independent review, human sign-off.", "gates": [{"id": "plan", "name": "Plan approval", "enforced": true, "before": ["developer", "qa"]}, {"id": "review", "name": "Review sign-off", "enforced": true, "before": ["security"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}}
---
## Phases
1. **Understand.** Restate the requirement in TASK.md (Requirements), list open questions and ask the human only what blocks you.
2. **Plan.** Write the approach, affected areas, risks and a test plan in TASK.md (Plan, Decisions). Split into independent pieces only if they really are independent.
3. **Implement.** Quick: do it yourself or with one developer. Standard/Thorough: one developer per piece, each in its own worktree (`cockpit run developer --task "<exact scope>"`).
4. **Validate.** Run the relevant tests and linters; Standard/Thorough: a QA engineer for missing tests and edge cases.
5. **Review.** Standard: an independent reviewer (`cockpit run reviewer`). Thorough: independent reviewer and security reviewer; UI changes also the UI/UX reviewer.
6. **Integrate.** Summarise changes, validation and review results in TASK.md; prepare the branch for merge. Never merge or push to shared branches without the merge approval.

## Completion criteria
- [ ] Requirements in TASK.md are met, or the gaps are listed under Remaining work
- [ ] Tests cover the change and pass; linters pass
- [ ] Review findings are fixed or explicitly accepted by the human (Standard/Thorough)
- [ ] TASK.md Changes and Validation are complete
- [ ] The human approved the merge (if a merge gate applies)
