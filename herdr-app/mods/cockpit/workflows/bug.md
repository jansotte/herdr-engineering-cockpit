---
id: bug
label: Bug investigation
order: 2
description: Reproduce, find the root cause, fix with a regression test.
profiles: {"quick": {"summary": "Lead reproduces, fixes and adds a regression test.", "gates": []}, "standard": {"summary": "Reproduce and root-cause first, approved fix plan, developer fix, independent review.", "gates": [{"id": "fix-plan", "name": "Root cause and fix plan", "enforced": true, "before": ["developer"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}, "thorough": {"summary": "As Standard, plus QA on related paths and a security look when input handling is involved.", "gates": [{"id": "fix-plan", "name": "Root cause and fix plan", "enforced": true, "before": ["developer", "qa"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}}
---
## Phases
1. **Reproduce.** Find the smallest reliable reproduction. Record steps, inputs, expected and actual behaviour in TASK.md (Findings). If you can't reproduce it, say so and ask the human before guessing.
2. **Root cause.** Trace the cause in the code; distinguish cause from symptom. Record evidence (file:line, logs, failing test) in Findings.
3. **Fix plan.** Describe the minimal fix and its risk in TASK.md (Plan, Decisions).
4. **Fix.** Write a failing regression test first, then the fix (yourself in Quick; a developer in its own worktree otherwise).
5. **Validate.** Run the regression test and the surrounding suite. Thorough: QA checks related paths.
6. **Review.** Standard/Thorough: independent reviewer.

## Completion criteria
- [ ] Reproduction and root cause are documented in TASK.md
- [ ] A regression test fails before and passes after the fix
- [ ] The surrounding test suite passes
- [ ] Review findings are resolved or accepted (Standard/Thorough)
- [ ] Remaining risks are listed under Remaining work
