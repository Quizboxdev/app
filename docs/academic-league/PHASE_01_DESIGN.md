# Phase 01 design and report, slice A: hierarchy foundation

Status: **In progress.** Slice A (this change) builds the structures and the rules. Slice B (backfill of existing data) and the screens are not built, so **no real learner has an enrolment yet** and the Phase 01 acceptance statement is not yet met in practice.

Migration: `supabase/migrations/20261204100000_league_hierarchy_foundation.sql`. Rollback: `supabase/rollback/league_hierarchy_foundation.sql`. Test: `lib/core/league-hierarchy-sql.test.ts`. Flag: `flags.league_hierarchy` (default off).

## 1. What it adds

All new objects live in a private schema `quizbox_league`. Browsers cannot read any table; they call `public.league_*` functions only. **No existing table, function or policy is changed** (the test compares the whole `public` schema shape and policies before and after).

| Object | Purpose | Plan reference |
|---|---|---|
| `regions`, `districts` | Region and district entities per market, replacing free text as the key for ranking and isolation | §5, OD-06 |
| `institution_geo` | One row per school: market, region, district, and whether it was set by an administrator or derived from text | §5 |
| `academic_periods` | Academic year and term per market, non-overlapping | §5 (academic year, term) |
| `learner_enrolments` | A learner's school, class, level and section for a date range `[valid_from, valid_to)`, with a verification status and source | §5 (historical traceability), Phase 01 acceptance |

Rules enforced in the database:

- **One cohort at any date.** Two enrolments of one learner can never overlap (trigger `LG_ENROLMENT_OVERLAP`); only one can be current.
- **History is never rewritten.** A row can be closed once (end date and reason) and never edited or deleted, even by the database owner (`LG_HISTORY_IMMUTABLE`). A wrong entry is ended as `CORRECTION` and entered again.
- **An unproven school is never shown as verified.** `verification` is `VERIFIED` only when the learner is an active student member of that school; otherwise `SELF_DECLARED` (or `RECONSTRUCTED` for backfilled guesses). A `VERIFIED` row must name a school (check constraint).
- **Transfers and promotions close the old row** instead of changing it, so results stay with the school and level where they were earned.

## 2. Functions and who may call them

All are `security definer`, pin `search_path`, check the flag first, are revoked from `public` and `anon`, and granted to `authenticated` only. Every write adds an audit-log entry.

| Function | Allowed callers |
|---|---|
| `league_region_create`, `league_district_create`, `league_geo_set`, `league_geo_preview`, `league_geo_apply`, `league_period_create` | Administrators only (`public.qb_challenge_admin()`) |
| `league_regions`, `league_periods` (read) | Administrators, and users with an active membership of that market. Anyone else gets `LG_MARKET_FORBIDDEN` |
| `league_enrol` | Administrators; verified staff of the school, and only for that school's active student members |
| `league_transfer` | Administrators; verified staff of the **receiving** school, whose student member the learner must already be. The old school's staff cannot push a learner out |
| `league_promote`, `league_end_enrolment` | Administrators; verified staff of the learner's current school |
| `league_cohort_at`, `league_enrolment_history` | The learner; an administrator; a guardian with a consented, in-window `can_view_progress` link. **School staff see only rows of their own school.** A stranger gets null or empty, so existence is not leaked |

`league_cohort_at` returns the market, region, district, school, class, level, section, verification and a `cohort_key` (`market:school:level:year-term`).

## 3. Mapping the plan's Phase 01 tests to the test file

| Plan test | Covered by |
|---|---|
| Create and retrieve authorised market records | "markets, regions and districts" |
| Correct regional and school associations | "associates a school...", "maps free-text regions..." |
| Confirm class membership | "checks the class belongs to the school and level" |
| Historical affiliation preservation | "keeps the old school's history..." and "never rewrites or deletes history" |
| Grade progression | "promotes to a later level..." |
| Market isolation | region and period reads across markets; market mismatch on enrolment |
| Unauthorised membership changes rejected | enrolment, transfer, promote and end tests (other school's staff, learner, guardian, anonymous) |
| Flag off changes nothing | "switched off" (public schema shape and policies unchanged; all calls refused) |
| Rollback | "rolls back to the original shape and can be applied again" |

20 tests, all passing on isolated PostgreSQL (PGlite). Run the whole file with `npx vitest run lib/core/league-hierarchy-sql.test.ts`.

## 4. Assumptions taken as defaults (owner can overrule in review)

| ID | Assumption | Source |
|---|---|---|
| A-1 | New League tables go in a private schema reached through functions (OD-05 recommendation) | `DECISION_REGISTER.md` |
| A-2 | Regions and districts become entities seeded from school text, reviewed by the owner before apply (OD-06 recommendation). `league_geo_preview` shows what would be created; `league_geo_apply` needs `p_confirm = true` and never overwrites an administrator's mapping | `DECISION_REGISTER.md` |
| A-3 | Only platform administrators write reference data. Market-scoped administrator roles (`quizbox_market.market_allowed`) are **not** used yet because that helper could not be tested against its real definition | audit 4.4 |
| A-4 | `student_profiles.institution_id`, `class_memberships` and `student_level_history` are left alone. League enrolments are a **second record** until slice B reconciles them (risk R-21) | additive rule |
| A-5 | One enrolment per learner at a time (school plus class plus level). Concurrent membership of two schools is not modelled | simplest unambiguous cohort |
| A-6 | Competition season (plan §5) is not modelled here; it belongs with the ranking phase | scope |
| A-7 | Verification is derived from active student membership of the school, using the existing `institution_memberships` | existing data |

## 5. Not built in this slice

- **Backfill (migration M2):** creating enrolments for existing learners from `class_memberships`, `student_profiles` and `student_level_history`, with `RECONSTRUCTED` where dates are inferred, plus a dry-run count report.
- **Reconciliation** between `student_profiles.institution_id` and the current enrolment, and a decision on which becomes authoritative.
- **Screens** for administrators (reference data, mapping review) and school staff (enrolment and promotion).
- **Section as its own entity** (only a label on the enrolment today).
- **Wiring** of the existing promotion and class-join flows to create enrolments automatically.

## 6. What was and was not verified

Verified: the migration applies and re-applies on isolated PostgreSQL; the 20 tests above; the rollback restores the original `public` shape; the release-kit parts for the migration are within the size limit (see `TEST_REGISTER.md`).

**Not verified:**
- Against the real schema. The test uses stand-ins for `markets`, `academic_levels`, `institutions`, `institution_memberships`, `classes`, `user_market_memberships`, `account_relationships`, `profiles` and the `quizbox_core` helpers, as the migration chain does not create every dependency (audit 4.4). Column names were taken from migrations; the real `markets`, `academic_levels` and `classes` definitions should be compared before applying.
- On Preview or Production: the owner applies it (Preview first, then the fingerprint comparison). Not applied by the agent.
- Query performance on real volumes; the indexes are proportionate guesses.
- Any screen (none exists).
- The docs were not re-run through CI at the time of writing; see the pull request.
