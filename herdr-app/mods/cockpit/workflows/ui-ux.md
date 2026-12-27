---
id: ui-ux
label: UI/UX improvement
order: 5
description: Improve a user-facing flow: audit, agreed direction, implementation, accessibility check.
profiles: {"quick": {"summary": "Lead makes a small, contained UI fix and checks accessibility basics.", "gates": []}, "standard": {"summary": "UI/UX audit, agreed direction, developer implementation, UI/UX review.", "gates": [{"id": "design", "name": "Design direction", "enforced": true, "before": ["developer"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}, "thorough": {"summary": "Audit, agreed direction, implementation, UI/UX, QA and independent review.", "gates": [{"id": "design", "name": "Design direction", "enforced": true, "before": ["developer", "qa"]}, {"id": "merge", "name": "Merge approval", "enforced": false}]}}
---
## Phases
1. **Audit.** Review the current flow (Standard/Thorough: `cockpit run ux` for an independent audit): usability, consistency with the design system, accessibility (WCAG 2.2 AA), responsive behaviour, empty/loading/error states, copy. Record findings by severity in TASK.md.
2. **Direction.** Propose the changes, with before/after descriptions and the components affected. Keep to the existing design system unless the human agrees otherwise.
3. **Implement.** Quick: yourself. Otherwise a developer in its own worktree.
4. **Validate.** Keyboard navigation, focus order, labels, contrast, screen-reader names; component and end-to-end tests where the repository has them. Thorough: QA.
5. **Review.** UI/UX reviewer on the result; Thorough: independent reviewer too.

## Completion criteria
- [ ] Audit findings and the agreed direction are in TASK.md
- [ ] Changes follow the existing design system (or an approved deviation)
- [ ] Accessibility checks pass (keyboard, focus, labels, contrast)
- [ ] Tests pass; review findings resolved or accepted
