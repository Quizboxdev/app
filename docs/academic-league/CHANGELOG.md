# Academic League programme changelog

## 2026-12-04, Phase 01 slice B (enrolment backfill)

Added: migration `20261204110000_league_enrolment_backfill.sql` and rollback, test `lib/core/league-backfill-sql.test.ts` (10 tests), release-kit parts, and section 7 of `PHASE_01_DESIGN.md`. Adds one nullable column `basis` to `quizbox_league.learner_enrolments` and three administrator-only functions (`league_backfill_preview`, `league_backfill_apply`, `league_reconcile_report`). Same flag as slice A (`flags.league_hierarchy`, off). No existing table, function or policy changed; no screen reads enrolments yet. **Nothing has been run against real data**: the owner runs the preview on Preview first.

## 2026-12-04, Phase 01 slice A (hierarchy foundation)

Added: migration `20261204100000_league_hierarchy_foundation.sql` and rollback, test `lib/core/league-hierarchy-sql.test.ts`, release-kit parts for the migration, `docs/academic-league/PHASE_01_DESIGN.md`. Flag `flags.league_hierarchy` (default off). No existing table, function or policy changed. Not applied to Preview or Production.

## 2026-12-03, Phase 00 (Discovery, audit and baseline)

Added (documentation only, `docs/academic-league/`):

- `MASTER_IMPLEMENTATION_PLAN.md`: copy of the owner's plan as supplied (2,092 lines), unmodified.
- `EXISTING_SYSTEM_AUDIT.md`, `ARCHITECTURE.md`, `DATA_DICTIONARY.md`, `GAP_ANALYSIS.md`, `DEPENDENCY_REGISTER.md`, `RISK_REGISTER.md`, `DECISION_REGISTER.md`, `MIGRATION_REGISTER.md`, `TEST_REGISTER.md`, `DATA_AVAILABILITY_ASSESSMENT.md`, `PROTOTYPE_REVIEW.md`, `VALIDATION_REPORT.md`, `HANDOVER.md`.

Changed: nothing outside `docs/academic-league/`.
Database: no migrations, no schema change.
Flags: none added.
