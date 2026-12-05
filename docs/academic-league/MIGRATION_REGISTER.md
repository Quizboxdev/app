# Migration register and planned migration strategy

## 1. Migrations created in Phase 00

**None.** Phase 00 is read-only; the plan's gate forbids significant schema change until the audit is complete. Nothing in `supabase/migrations/` or `supabase/rollback/` was added or modified.

## 2. Rules every League migration follows (from `AGENTS.md` §5 and §6 and the hygiene test)

1. New file `supabase/migrations/<real timestamp>_<name>.sql` plus `supabase/rollback/<same name>.sql`.
2. Additive and idempotent: `create ... if not exists`, no destructive `drop` or column rewrite on live tables.
3. A pglite test in `lib/**/**-sql.test.ts` that applies the migration, exercises each function, proves the authorisation matrix and proves rollback.
4. Every `SECURITY DEFINER` function: `set search_path = ''`, grants stated in the same migration, no grant to `anon` unless on the hygiene allow-list.
5. RLS enabled on every new table; no new table exposed to the Data API without policies.
6. New behaviour reads a default-off `platform_settings` flag `flags.league_*`; tests prove unchanged behaviour when off.
7. Regenerate the release kit (`python scripts/release/make_release_kit.py`) and commit the result.
8. The **owner** applies the migration: Preview first, then fingerprint comparison, then Production. Agents never apply.

## 3. Proposed sequence (subject to owner decisions OD-05 and OD-06, and dependency D-01)

| Order | Migration (working name) | Phase | Content | Depends on |
|---|---|---|---|---|
| M1 | `league_foundation` (built as `20261204100000_league_hierarchy_foundation`, slice A: **not yet applied anywhere**; backfill moved to M2) | 01 | Schema `quizbox_league` (if OD-05 agrees), `region` and `district` reference tables, mapping from free text, academic period table, enrolment validity (`valid_from`, `valid_to`) added additively | D-01, D-02, OD-05, OD-06 |
| M2 | `league_enrolment_backfill` (built as `20261204110000_league_enrolment_backfill`, slice B: **not yet applied anywhere**) | 01 | Backfill of enrolments from `student_profiles`, `class_memberships`, `student_level_history` and the school directory, as RECONSTRUCTED rows; dry-run preview, batched apply needing confirmation, reconciliation report; idempotent | M1 |
| M3 | `league_evidence_ledger` (built as `20261204140000_league_evidence_ledger`, Phase 02 slice A: **not yet applied anywhere**) | 02 | Ledger table (append-only), source enum, idempotency key (the pair source and source reference), question version reference, institution and enrolment snapshot, integrity and eligibility status (as an append-only event table). No adapter yet: that is M4 | M1 |
| M4 | `league_ledger_adapters` (slice B built as `20261204150000_league_ledger_adapters`: **historical backfill of assignment and challenge evidence only, preview, confirmed batched apply and reconcile; no live writer; not yet applied anywhere**; slice C built as `20261204160000_league_ledger_live_challenge`: live writer for challenge submissions only, one trigger on `public.challenge_attempts`, off behind `flags.league_ledger_live`, **not applied anywhere**; slice D built as `20261204170000_league_ledger_live_attempts`: corrected attempt reader (R-26) and live writer for assignment, practice, sponsor and mock attempts, one trigger on `public.attempts`, off behind `flags.league_ledger_live_attempts`, **not applied anywhere**; slice E built as `20261204180000_league_question_families`: a private view giving each ledger row its question family and an administrator repetition report, read-only, **not applied anywhere**; slice F built as `20261204190000_league_response_revisions`: independence of an answer recorded at the source (a trigger on `public.responses` that records an answer changed after it was graded, capture windows, the reader's ASSISTED, INDEPENDENT or UNKNOWN label and a counts-only report), off behind `flags.league_response_revisions`, **not applied anywhere**; Phase 03 slice G0 built as `20261204200000_league_ledger_unanswered`: unanswered questions of submitted attempts read as 0 (decision OD-17), a corrected challenge reader, and a private view from a ledger row to its attempt, no flag, **not applied anywhere**) | 02 | Adapters from practice, assignments, challenges, sponsor competitions, inter-school and mock exams; fix `hint_used` and `attempt_number` at source | M3 |
| M5 | `league_scoring_policy` (built as `20261204230000_league_scoring_policy`, Phase 03 slice H: **three private tables (policies, versions, events), ten functions, two-administrator approval, immutable approved versions, effective dates, dry run; seeds nothing, nothing reads it yet, off behind `flags.league_scoring_policy`, not applied anywhere**; and `20261205010000_league_scoring_eligibility`, slice I: **four more policy parameters through the slice H hooks, the one function that decides which ledger rows may count and why not, three read functions; writes nothing, seeds only its flag, off behind `flags.league_scoring_eligibility`, not applied anywhere**) | 03 | Versioned policy tables, effective dates, approval, dry-run support | M3 |
| M6 | `league_indices` (first part built as `20261204210000_league_descriptive_metrics`, Phase 03 slice G: **descriptive metrics only, read-only, off behind `flags.league_scoring_descriptive`, no score or index, not applied anywhere**; second part built as `20261204220000_league_question_ttf`, Phase 03 slice G1: **server-measured time to finish a question, one private append-only table, replaces the slice D live writer to derive the times in its own exception block, off behind `flags.league_time_to_finish`, not applied anywhere**; third part built as `20261205020000_league_subject_mastery`, Phase 03 slice J: **the counted sample, subject mastery and QMI computed on request (nine private functions and four readers), stores nothing, seeds only its flag, off behind `flags.league_scoring_mastery`, not applied anywhere**; fourth part built as `20261205030000_league_scoring_indices`, Phase 03 slice K: **QPI, QCI, QCOI and QGI computed on request, two more policy parameters through the slice H hooks, eleven functions, stores nothing, seeds only its flag, off behind `flags.league_scoring_indices`, not applied anywhere**; fifth part built as `20261205040000_league_scoring_results`, Phase 03 slice L: **one private append-only table of stored results with revisions and ranking keys, nine functions, administrators only, seeds only its flag, off behind `flags.league_scoring_results`, not applied anywhere**; sixth part built as `20261205050000_league_scoring_review`, Phase 03 slice M: **the administrator scoring dry run, counts only, one STABLE function and its guard, no table, seeds only its flag, off behind `flags.league_scoring_review`, not applied anywhere**; seventh part built as `20261205060000_league_curriculum_drilldown`, Phase 04 slice N: **the administrator curriculum drill-down and shape report, two STABLE functions, helpers, one empty private table of further indicators a question evidences, seeds only its flag, off behind `flags.league_curriculum_drilldown`, not applied anywhere**) | 03 to 04 | QMI, QPI, QCI, QCOI, QGI computation and node-level mastery with evidence-sufficiency states | M4, M5 |
| M7 | `league_rankings` | 05 | Cohorts, snapshots, ranks with ties, eligibility gates, institutional aggregates | M6 |
| M8 | `league_badges_registry` | 07 | Badge definitions, awards lifecycle, credential registry, verify and revoke | M7 |
| M9 | `league_integrity` | 11 | Flags, review queue, holds, disputes, audit trail | M7 |

Each row becomes one or more pull requests. M2 and M4 touch existing data or existing writers and need an explicit owner review of the dry-run counts before Preview.

## 4. Data migration and reconciliation principles

- **Never delete or rewrite source evidence.** The ledger is derived and append-only; sources remain authoritative.
- **Backfill with provenance.** Each backfilled row records its source table, source id and a "reconstructed" flag where a field (for example school at the time) is inferred; ranking rules decide whether inferred rows count.
- **Reconcile before enabling.** For every source, source totals must equal ledger totals (T-07) and the report is attached to the phase report.
- **Erasure.** Rows for erased learners (`erased_at`) are tombstoned in aggregates, not silently kept.
- **Rollback is forward-recovery for data.** Rolling back a migration restores structure; data written meanwhile is preserved in a quarantine table before drop, as the plan requires.

## 5. Known obstacles

- Tables used but not created by any migration (audit 4.4): obtain real DDL first (D-01).
- The release-kit test is red on `main` (`TEST_REGISTER.md`); new migrations cannot cleanly regenerate the kit until that is resolved (OD-10).
- Several existing migrations use non-calendar version prefixes; new ones use real timestamps greater than `20261130100000`.
