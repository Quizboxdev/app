# Phase completion report: Phase 00, Discovery, audit and baseline

Format: plan §25. Date 2026-12-03. Revision audited: `origin/main` `890697a5`.

## Phase ID and title
Phase 00, Discovery, Audit and Baseline.

## Implementation status
**Passed with documented limitations.** All nine Phase 00 deliverables exist, but the data quality assessment is **schema-level only** (real data was not measured, by rule) and the prototype was reviewed statically. See Acceptance criteria.

## Scope completed
Read-only audit of the repository, 194 migrations, the application surface, roles, engines, curriculum model, hierarchy, leaderboards, brand assets, test infrastructure and deployment; static prototype review; baseline regression run on `origin/main`; planning registers.

## Files created
All under `docs/academic-league/` (13 documents, plus the copy of the plan):
`MASTER_IMPLEMENTATION_PLAN.md`, `EXISTING_SYSTEM_AUDIT.md`, `ARCHITECTURE.md`, `DATA_DICTIONARY.md`, `GAP_ANALYSIS.md`, `DEPENDENCY_REGISTER.md`, `RISK_REGISTER.md`, `DECISION_REGISTER.md`, `MIGRATION_REGISTER.md`, `TEST_REGISTER.md`, `DATA_AVAILABILITY_ASSESSMENT.md`, `PROTOTYPE_REVIEW.md`, `VALIDATION_REPORT.md`, `CHANGELOG.md`, `HANDOVER.md`.

## Files modified
None.

## Database migrations
None. No schema change was made or proposed for application. A planned sequence is in `MIGRATION_REGISTER.md`.

## Automated tests
Baseline on `origin/main` (details and failure analysis in `TEST_REGISTER.md`):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Pass, 0 errors |
| `npx eslint .` | Pass, 0 errors, 3 warnings |
| `npx vitest run` | **2 failed**, 2620 passed, 119 skipped |
| `npm run build` | Pass, 176 static pages, 1 pre-existing bundler warning |
| `npm audit` | **Not run** |
| Live acceptance suites (119 tests) | Skipped (need credentials) |

The two failures exist on `main` and are unrelated to this phase: a release-kit size test that fails only because of Windows CRLF conversion (the committed file is 8907 characters, 9014 after conversion), and a heartbeat test probably broken by the passing of its hard-coded date window.

## Visual validation
**Not performed.** No screen was opened in a browser; no prototype artboard was rendered.

## Security validation
- No code or data change, so no new attack surface.
- Static reading of RLS and privilege migrations found no gap, **but** the scanner cannot read loop-applied RLS, so absence of a finding is not proof. Live fingerprint comparison is outstanding (D-02).
- Migration hygiene rules that will bind League functions were identified (`MIGRATION_REGISTER.md` §2).
- Material findings with a security flavour: minors on public boards (R-05), credential forgery (R-17), gaming (R-16).
- `supabase/prod_dump/` (untracked in the owner's folder) was deliberately **not read**.

## Data reconciliation
**Not applicable and not performed.** No source or aggregate totals were available. A read-only SQL pack for the owner is in `DATA_AVAILABILITY_ASSESSMENT.md`. The 68.75% and 52 to 76 fixtures from the plan are recorded as tests T-01 and T-02 for Phase 03.

## Outstanding risks
Full list in `RISK_REGISTER.md` (20 items). The most important:
1. R-01 / F-16: the migration chain does not create at least 11 tables it uses, so League migrations cannot be fully tested until the real definitions are obtained.
2. R-02 / F-02: `hint_used` and `attempt_number` are written as constants, so independence is unknowable for historic events.
3. R-03 / F-01: four competition engines with separate evidence stores, none feeding the learning ledger.
4. R-04: no validated weights or thresholds; existing mastery formula must stay separate from QMI.
5. R-05: ranking children requires an identity and consent decision before any public board.
6. R-12 / R-13: the CI gate may be red on `main` today because of the date-bound heartbeat test (CI not inspected).

## Decisions made
`DECISION_REGISTER.md` Part B (C-01 to C-09). Twelve owner decisions are open (Part A).

## Acceptance criteria
Criteria are those listed under the plan's Phase 00 deliverables and gate.

| Criterion | Status | Evidence |
|---|---|---|
| Existing system architecture map | **Passed** | `ARCHITECTURE.md`, `EXISTING_SYSTEM_AUDIT.md` |
| Database entity relationship map | **Passed with limitation** | `DATA_DICTIONARY.md` concept map and generated table inventory. No ER diagram of column-level foreign keys was produced; 11 tables cannot be mapped (audit 4.4) |
| Data availability and quality assessment | **Blocked (partly)** | Schema-level assessment done; measurement needs owner-run SQL (D-03) |
| Existing component inventory | **Passed** | Audit §10 and reuse inventory in `GAP_ANALYSIS.md`; not every component enumerated individually |
| Gap analysis | **Passed** | `GAP_ANALYSIS.md` for QBL-01 to QBL-18 |
| Implementation dependency register | **Passed** | `DEPENDENCY_REGISTER.md` |
| Risk register | **Passed** | `RISK_REGISTER.md` |
| Baseline regression test report | **Passed with limitation** | `TEST_REGISTER.md`; baseline is red (2 pre-existing failures); `npm audit` not run |
| Planned migration strategy | **Passed** | `MIGRATION_REGISTER.md` |
| Gate: no significant schema change before audit completes | **Passed** | No schema change made |
| Gate: plan grounded in repository evidence | **Passed with limitation** | Evidence tagged verified or inferred; live-schema confirmation outstanding |

## Next phase
**Phase 01, Market and academic hierarchy.** Prerequisites before Phase 01 can start:
1. Owner supplies the real DDL for the uncreated tables (D-01) and, ideally, runs the fingerprint comparison (D-02).
2. Owner answers OD-04, OD-05 and OD-06 (PR strategy, schema placement, region and district approach).
3. Owner decides how to handle the two failing baseline tests (OD-10).
4. Owner reviews this phase's documents; corrections to the audit are expected after the live-schema check.

Phase 02 additionally needs the data profiling results (D-03, OD-07, OD-09).

## Handover instructions
See `HANDOVER.md`.

## What was not verified (summary)
No live database, no Production or Preview data, no screens in a browser, no CI run, no `npm audit`, no prototype rendering, the Visual Product Outlook document partly unread (sections after 08), the owner's untracked `supabase/prod_dump/` and other untracked content not opened.
