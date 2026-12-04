# Phase 02 design notes (evidence ledger)

**Status: input to the design, not the design.** Nothing here is built, no migration exists, and the design is not frozen. It records what the first real-data profile (`DATA_AVAILABILITY_ASSESSMENT.md` section 5, 2026-12-04) means for migrations M3 `league_evidence_ledger` and M4 `league_ledger_adapters` in `MIGRATION_REGISTER.md`, and which decisions are needed before the design can be frozen (risk R-18).

## 1. What the data says the ledger must do

| Finding | Consequence for the ledger |
|---|---|
| `hint_used` and `attempt_number` are constant on every event in both databases | The ledger carries its own independence flag, set at the source going forward. Rows written before the ledger are marked "independence unknown" and are not treated as independent. |
| No question version on events or responses; versions exist (`question_versions`, `assignment_question_versions`) | Each ledger row stores a question-version reference. For history it is filled only where an assignment pinned a version; otherwise it stays empty and the row is marked accordingly. |
| School and level at the time cannot be reconstructed; no learner has an institution | Each ledger row stores a snapshot of the learner's enrolment (school and level) taken when the evidence is written. Evidence written before a learner has an enrolment carries no snapshot and cannot count toward a school or level ranking. |
| `responses` joined to `attempts` is the complete record; `learning_events` is a summary | The historical backfill reads `responses` and `attempts`, not `learning_events`. |
| Only the challenge engine holds competition evidence (25 to 28 attempts); other engines are empty or absent | The first adapter covers challenge attempts. The others are added when they have data (risk R-03). |
| Under 10 learners per level, in both databases | A minimum cohort size is a design input, not a later tuning step. |
| 9 of 64 (Production) and 6 of 23 (Preview) submitted attempts failed a scoring smoke check | Production follow-up (assessment 5.4): not a defect. Scores, percentages and correct counts are consistent on all 64 attempts; the disagreement came from attempts with unanswered questions, which have no response row. The adapter still records the source's own score next to the recomputed one and reports disagreements per source before any ranking reads it. |
| Unanswered questions have no row in `responses` (11 of 64 Production attempts) | The ledger must decide whether an unanswered question is evidence. If it is, the adapter takes the count from the attempt (`unanswered_count`) or the assigned question list, not from `responses`. This is part of decision OD-07. |

## 2. Proposed shape (for review)

These are proposals, not decisions.

- **Table.** One append-only table in the private `quizbox_league` schema, written only by database functions with explicit permissions and row-level security (`AGENTS.md` §6). No update or delete path for evidence rows; corrections are new rows that reference the row they correct.
- **Fields.** Learner; source (enum: practice, assignment, challenge, and later sponsor, inter-school, mock); source row identifier; idempotency key (unique per source row, so a retry or a replay writes nothing twice); question and question-version reference; curriculum node; correct or not and marks; response time; independence flag with an "unknown" value; enrolment snapshot (school, level, academic term); evidence quality (the R-03 attribute); integrity status and eligibility status; created time.
- **Flag.** `flags.league_evidence_ledger`, default off, depending on `flags.league_hierarchy`. With the flag off nothing is written and every existing flow behaves as before, with a test that proves it.
- **Adapters (M4).** One per source, behind the same flag. Challenge first. Each adapter reconciles its totals against the source before it is switched on (R-03).
- **Backfill.** A dry-run report first (counts by source, how many rows lack a snapshot, a version or independence), then a confirmed, batched apply, mirroring the Phase 01 backfill.
- **Tests.** PGlite tests in the style of `lib/core/league-*-sql.test.ts`: append-only enforcement, idempotent replay, permission and row-level-security checks, flag-off behaviour unchanged.

## 3. Decisions and gates before the design is frozen

| Item | Needed | Why |
|---|---|---|
| OD-07 which evidence counts for ranking | Owner decision | Decides what eligibility status means and which sources are adapted first. The recommendation already in the register is controlled assessment evidence for ranking, with practice at lower weight. |
| Minimum cohort size for showing any ranking (OD-14) | Owner decision | No level has 10 learners with events; small cohorts can single out minors (R-05, OD-13). |
| R-21 and R-25: which record of school and level is authoritative | Owner decision | The enrolment snapshot copies one of two records that can disagree. |
| Whether an unanswered question counts as evidence | Owner decision, with OD-07 | See the unanswered-questions row in section 1. |
| Preview scoring check (6 of 23) | Optional: owner re-runs the follow-up on Preview | Only to confirm the same cause; Production is consistent. |
| `assessment_results` | None needed now | It is an attempt-level summary (64 rows, equal to submitted attempts); the ledger reads `attempts` and `responses`, not this table. |
| Phase 01 applied on Preview, then Production, with learners enrolled | Owner (`APPLY_LEAGUE.md`) | Without enrolments the ledger cannot take snapshots. |

## 4. What is not decided here

Weights, minimum evidence per learner, how many questions make a result count, how ties and corrections affect standings, and any public display. Those belong to Phase 03 and later and need real volume.
