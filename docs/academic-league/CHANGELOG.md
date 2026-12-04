# Academic League programme changelog

## 2026-12-04, Phase 03 scope and the owner's answers on OD-17 to OD-20 (documents only)

Added `PHASE_03_SCOPE.md` (what Phase 03 must deliver, what Phase 02 gives and lacks, slices G0 to M, risks), decisions OD-17 to OD-20 in the register (OD-17 and OD-19 decided, OD-18 answered with a reading to confirm, OD-20 direction given), and a proposed QuizBox subject formula (section 5A): at most 50 questions per subject over the topics, accuracy and coverage shown together, official only at full coverage, server-measured time to finish as the tie-break only. No code, migration or flag.

## 2026-12-04, Phase 02 slice F (independence of an answer, recorded at the source)

Added: migration `20261204190000_league_response_revisions.sql` and rollback, test `lib/core/league-response-revisions-sql.test.ts` (24 tests), release-kit parts, section 10 of `PHASE_02_DESIGN_NOTES.md`, a slice F section in `APPLY_LEAGUE.md`, risk R-27 and decision OD-16. The code of the live submit and practice path shows there is no hint request (a hint is returned only after the answer) and that `learning_events.hint_used` and `attempt_number` are constants, so the only way an answer can be assisted is to change it after it was graded. A trigger on `public.responses` records exactly that (a count and the first graded outcome, one row only for an answer that was changed), behind `flags.league_response_revisions`, off by default; capture windows record when it was on; the slice D reader now labels ledger rows ASSISTED, INDEPENDENT or UNKNOWN. An administrator report, `league_revision_report()`, gives counts. No existing function, column, policy or grant changes. Not applied anywhere; the real functions and tables were not exercised.

## 2026-12-04, Phase 02 slice E (question families and repetition report, read-only)

Added: migration `20261204180000_league_question_families.sql` and rollback, test `lib/core/league-question-families-sql.test.ts` (13 tests), release-kit part, section 9 of `PHASE_02_DESIGN_NOTES.md`, a slice E section in `APPLY_LEAGUE.md`, and decision OD-15 (how repeated questions are credited, Phase 03). A private view gives each ledger row its question family (the bank's `duplicate_group_id`, else the question itself) and an administrator report counts repeats by learner and family. No existing object changed, nothing written, no new flag. Not applied anywhere; the real question bank was not exercised.

## 2026-12-04, Phase 02 slice D (corrected attempt reader and live writer for attempts)

Added: migration `20261204170000_league_ledger_live_attempts.sql` and rollback, test `lib/core/league-ledger-live-attempts-sql.test.ts` (29 tests), release-kit part, section 8 of `PHASE_02_DESIGN_NOTES.md`, a slice D section in `APPLY_LEAGUE.md`, a feature switch for `flags.league_ledger_live_attempts` (default off). Corrects the slice B assignment reader (R-26: sponsor, mock and practice attempts, attempts with no assignment, answers in `selected_value`) and adds one `AFTER UPDATE OF status` trigger on `public.attempts`, isolated as in slice C. Replaces the slice B preview, apply and reconcile functions (same names and signatures; the reconcile output now has one object per source) and the slice C status function. Not applied anywhere; the real `qb_submit_attempt` and real tables were not exercised.

## 2026-12-04, map of assignment-attempt submission (documents only)

Added `ASSIGNMENT_SUBMIT_MAP.md` (read-only study of every place an assignment attempt is started, saved and submitted, from the migration files and the app code) and risk R-26. Findings: one choke point (`qb_complete_attempt` to `qb_submit_attempt`), so one trigger on `attempts` covers every kind of attempt; grading happens before the status becomes `submitted`; the live functions are copies edited after the files (`core_qb_*`), so the files are not proof of what runs; and the merged slice B reader is too coarse (labels sponsor and mock attempts as ASSIGNMENT, drops attempts without an assignment such as scheduled ones, reads a `selected_value` answer as unanswered). A read-only check for the owner is ready outside the repository (`Content\Academic League\db-checks\league-attempt-map-check.ps1`). No code, migration or flag changed; nothing applied; nothing verified against a live database.

## 2026-12-04, Phase 02 slice C (live writer for challenge submissions)

Added: migration `20261204160000_league_ledger_live_challenge.sql` and rollback, test `lib/core/league-ledger-live-sql.test.ts` (17 tests), release-kit part, section 7 of `PHASE_02_DESIGN_NOTES.md`, a slice C section in `APPLY_LEAGUE.md`, a feature switch for `flags.league_ledger_live` (default off). **The first change to an existing table:** one `AFTER UPDATE OF submitted_at` trigger on `public.challenge_attempts` that writes a submitted attempt's answered questions to the ledger. Isolated so a learner's submission can never fail because of it (exception block, per-attempt rollback, a private failure log, an administrator status function); missed attempts are found by the slice B reconcile and written by its backfill. No existing function, column, policy or grant changed. Same defaults as slice B (OD-07, OD-14 and R-21 still open). Fingerprints regenerated. Not applied anywhere; the real `challenge_submit` was not exercised (the tests use a stand-in that follows its order).

## 2026-12-04, Phase 02 slice B (assignment and challenge evidence into the ledger, backfill only)

Added: migration `20261204150000_league_ledger_adapters.sql` and rollback, test `lib/core/league-ledger-adapters-sql.test.ts` (20 tests), release-kit parts, section 6 of `PHASE_02_DESIGN_NOTES.md`, a slice B section in `APPLY_LEAGUE.md`. A read-only function shapes existing assignment and challenge answers as ledger facts; administrators get a preview (counts), a confirmed batched apply and a reconcile. **Built on the register's recommended defaults, not owner decisions:** an unanswered question is skipped and counted, evidence quality is stored as a fact (CONTROLLED, SELF_PACED, COMPETITION), independence is UNKNOWN, the snapshot comes from the League's own enrolment. No existing table, function, policy or trigger changed; **nothing writes when a learner submits an attempt** (live adapters are a later slice); no flag added (uses `flags.league_evidence_ledger`). The release-kit fingerprints were regenerated to include it. Not applied anywhere and not run on real data.

## 2026-12-04, release-kit fingerprints regenerated (tooling and documents only)

Regenerated `docs/release/db_fingerprint_A.sql` and `_B.sql` in an LF checkout, so they now cover all migrations from 20261020 including the five League migrations (the old ones had not been rebuilt for many migrations). `lib/core/release-kit.test.ts` now accepts the `data-only` status and reads both parts when it checks the PARTIAL and ok logic (a version moves between A and B as migrations are added). Only the two fingerprint files were kept from the generator's output: older SQL parts and the copy list it also rewrites were left unchanged. `APPLY_LEAGUE.md` and `FINGERPRINT_HISTORY.md` updated. No migration, code behaviour or flag changed; nothing applied.

## 2026-12-04, Phase 02 slice A (evidence ledger foundation)

Added: migration `20261204140000_league_evidence_ledger.sql` and rollback, test `lib/core/league-ledger-sql.test.ts` (38 tests), release-kit parts, section 5 of `PHASE_02_DESIGN_NOTES.md`, an apply section in `docs/release/APPLY_LEAGUE.md`. Two private tables (an append-only evidence ledger and an append-only status history), an internal idempotent writer that takes the enrolment snapshot itself, administrator functions to record a review decision and to read counts, and a learner read; flag `flags.league_evidence_ledger` (default off, needs `flags.league_hierarchy`, listed in the administrator feature switches). No existing table, function or policy changed. **No adapter exists, so nothing writes evidence yet.** Independence, evidence quality and unanswered questions are stored as facts; what they are worth for ranking stays with OD-07 and OD-14. Not applied anywhere and not run on real data. Release-kit fingerprints A and B were not regenerated (the Windows checkout has CRLF line endings; they need an LF copy, a separate change).

## 2026-12-04, Phase 02 follow-up and register updates (documents only)

Recorded in the registers what the Phase 02 data profile settled: `RISK_REGISTER.md` R-18 (profile done; ranking rules still need volume and decisions), `DECISION_REGISTER.md` OD-09 (profiling done on Preview and Production, read-only) and OD-07 (adds: does an unanswered question count as evidence), and a new open decision OD-14 (minimum cohort size for showing any ranking, recommended 10). The Production follow-up (#160, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4) found the Q-12 scoring disagreement is not a defect (the 9 attempts concerned have unanswered questions, which are not stored as responses) and that `assessment_results` is an attempt-level summary of 64 rows, not question-level evidence. Preview was not re-run. No code, migration or flag changed; nothing was applied.

## 2026-12-04, Phase 02 data profile of Preview and Production (documents only)

Added: section 5 (measured results) and section 6 (what they mean for Phase 02) in `DATA_AVAILABILITY_ASSESSMENT.md`, and `PHASE_02_DESIGN_NOTES.md` (design inputs for migrations M3 and M4, not a frozen design). The owner ran a read-only profile on Preview and Production; the agent read the aggregate reports (counts and column names only, groups under 10 shown as "<10"). Found: `hint_used` and `attempt_number` are constants on every event in both databases; no event carries a question version; no learner has an institution; only the challenge engine holds competition evidence; no level has 10 learners with events; the scoring smoke check disagrees on 9 of 64 Production and 6 of 23 Preview submitted attempts (not established as a defect). Recorded honestly: the first Preview run went through the pooler and was not enforced read-only (all statements were `SELECT`; the script now sets and checks read-only itself). R-18 is satisfied for Phase 02 design inputs but not closed, because decisions OD-07 and a minimum cohort size are still open; `RISK_REGISTER.md` and `DECISION_REGISTER.md` are not edited here because PR #156 changes them. No code, migration or flag changed; nothing was applied.

## 2026-12-04, decisions on identity and consent for minors (documents only)

Recorded the owner's answers as decision C-14: learners under 18 appear on rankings as first name plus initial, public display needs consent from a parent or a teacher, and it applies to all current markets. OD-08 is marked decided; D-08 notes that the written legal position is not in the repository; R-05 is updated because first name plus initial identifies a child more than the alias-only plan did. New open decision OD-13 lists six details C-14 leaves open (what counts as teacher consent, withdrawal, learners with no parent or school, school shown beside a name, age threshold, ranking inside a class before consent) with a recommendation for each. No code, no migration, nothing applied.

## 2026-12-04, apply guide for Phase 01 (documents only)

Added: `docs/release/APPLY_LEAGUE.md`, the owner's guide to applying the four Phase 01 migrations (Preview first, then Production): order and release-kit parts, read-only checks before and after, the flags, what to expect from the data, how to turn it off and undo it. It records what the Preview rehearsal on 2026-12-04 did and did not prove (the four migrations applied in one rolled-back transaction; administrator and school-staff functions exercised against real Preview tables; nothing kept) and that Production was not read. Found: on Preview, 18 of 24 learners are Basic 4 to 6 and have no active level, so they cannot be enrolled (levels start at B7). Production was then read (read-only): the League is absent, dependencies present, no institutions yet, no `quizbox_interschool` schema, 12 of 54 learners at Basic 4 to 6. No code, migration or flag changed; nothing was applied.

## 2026-12-04, Phase 01 slice D (school-staff roster and screens)

Added: migration `20261204130000_league_school_roster.sql` and rollback (two read-only functions, `league_my_schools` and `league_school_roster`; no table or data change), test `lib/core/league-roster-sql.test.ts` (19 tests), release-kit part, section 10 of `PHASE_01_DESIGN.md`. New page `/league/roster` ("Academic League roster") where verified school staff see a school's learners and enrol, promote, transfer or end enrolments for the ones ticked, with a menu entry for teachers, the school area and administrators (only when `flags.league_hierarchy` is on). `/league` added to the pages every role may open; the database decides who may use it. Changes in a batch are separate database calls and the result names any that failed. Plain-words messages added for every error the League functions raise, with a test that fails if one is missing. **Risk R-25:** with `flags.league_enrolment_sync` on, a staff change that disagrees with the learner's profile can be overwritten by a later sync. Not applied anywhere and not run on real data.

## 2026-12-04, Phase 01 screens, part 1 (administrator setup page)

Added: `/admin/league` ("Academic League setup"): regions and districts, linking schools, academic terms, the backfill of existing learners (check, confirm, create in batches) and the comparison with student profiles. Files: `app/(app)/admin/league/page.tsx`, `components/league/LeagueCards.tsx`, `lib/api/league.ts`, `lib/league/text.ts`, tests. Menu entry under "Markets & organizations", shown only when `flags.league_hierarchy` is on; `league_hierarchy` added to the browser flag list. No migration and no database change: the page only calls the slice A and B functions. School-staff screens (enrol, promote, transfer, end) are **not** built; they need a roster function that does not exist yet (section 9.3 of `PHASE_01_DESIGN.md`).

## 2026-12-04, Phase 01 slice C (enrolments follow the existing flows)

Added: migration `20261204120000_league_enrolment_sync.sql` and rollback, test `lib/core/league-sync-sql.test.ts` (15 tests), release-kit parts, section 8 of `PHASE_01_DESIGN.md`. Deferred triggers on `public.student_profiles` and `public.class_memberships` keep each learner's current enrolment in step; new flag `flags.league_enrolment_sync` (default off, needs `flags.league_hierarchy`; listed in the admin feature switches); administrator function `league_sync_learner`. The backfill plan is now built on one shared derivation (`derive_cohort`). **Changed from slice A:** the learner foreign key on enrolments now cascades and the history guard allows deletion only once the learner's account is gone (reason: section 8.3). No existing function was edited; two triggers were added to two existing tables. Not applied anywhere and not run on real data.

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
