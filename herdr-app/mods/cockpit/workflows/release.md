---
id: release
label: Release readiness
order: 3
description: Assess whether a branch or tag is ready to ship; produce a go/no-go report.
profiles: {"quick": {"summary": "Lead runs the checklist and the test suite, writes the report.", "gates": [{"id": "go", "name": "Release go/no-go", "enforced": false}]}, "standard": {"summary": "Checklist, full test run, independent review of the release diff.", "gates": [{"id": "go", "name": "Release go/no-go", "enforced": false}]}, "thorough": {"summary": "Agreed scope first, then QA, security and independent review in parallel, then go/no-go.", "gates": [{"id": "scope", "name": "Release scope", "enforced": true, "before": ["qa", "security", "reviewer"]}, {"id": "go", "name": "Release go/no-go", "enforced": false}]}}
---
## Phases
1. **Scope.** Identify what is being released: the range of commits since the last release, linked issues, migrations, configuration and dependency changes. Record it in TASK.md (Requirements).
2. **Checks.** Build, full test suite, linters, dependency audit (e.g. `npm audit` where applicable), migrations dry-run if available. Record commands and results in Validation.
3. **Review.** Standard: independent review of the release diff. Thorough: QA (critical paths, upgrade path), security reviewer and independent reviewer, in parallel.
4. **Report.** Write a go/no-go report in TASK.md: blockers, risks, rollback plan, release notes draft.

This workflow does not deploy or tag anything. Do not push tags or start deployments.

## Completion criteria
- [ ] Release scope is listed (commits, migrations, config, dependencies)
- [ ] Build, tests, linters and the dependency audit ran; results recorded
- [ ] Review findings are classified as blocker / risk / accepted
- [ ] A rollback plan exists
- [ ] The human made the go/no-go decision
