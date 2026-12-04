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

## 5. Slice A as built (2026-12-04)

Migration `20261204140000_league_evidence_ledger.sql` with rollback `supabase/rollback/league_evidence_ledger.sql` and test `lib/core/league-ledger-sql.test.ts`. It is the part of section 2 that does not depend on the open decisions. Not applied anywhere and not run on real data. **No adapter exists, so nothing writes evidence yet.**

- **Tables (private schema `quizbox_league`):** `evidence_ledger` (one row per answered or unanswered question) and `evidence_status_events` (integrity and eligibility over time; the latest event is the current status, none means UNREVIEWED and PENDING). Row-level security on, no browser grants.
- **Append-only:** updates are refused, deletes are refused unless the learner's account is already gone (then the evidence goes with it, as enrolments do), and `TRUNCATE` is refused. A review decision is a new status event; evidence rows are never edited.
- **Idempotency:** unique on (source, source reference). The writer returns the existing row for a repeat and refuses a repeat that carries different facts (`LG_LEDGER_CONFLICT`), so a retry can never change history.
- **Snapshot:** the writer copies the learner's enrolment on the evidence date (UTC) and the academic period of that date. It is never taken from the caller. A learner with no enrolment that day gets no snapshot, and the result says so.
- **Stored as facts, not judged:** independence (INDEPENDENT, ASSISTED, UNKNOWN), evidence quality (CONTROLLED, SELF_PACED, COMPETITION, UNKNOWN) and an UNANSWERED outcome are accepted as given. What they are worth for ranking is OD-07 and OD-14, not decided here. No foreign key to a question or question version, so evidence outlives content changes.
- **Functions:** `quizbox_league.ledger_append` (internal writer, no browser can call it), `public.league_ledger_set_status` and `public.league_ledger_summary` (administrators; the summary returns counts only), `public.league_evidence_for` (the learner, an administrator, or a guardian with consent; school staff do not see individual evidence).
- **Flag:** `flags.league_evidence_ledger`, off by default, also needs `flags.league_hierarchy`. Off: the writer writes nothing and returns null; the public functions refuse with `QB_FEATURE_DISABLED`. It is listed in the administrator feature switches.
- **Not built:** adapters (M4), the historical backfill and its dry-run report, corrections that reference an earlier row, any ranking read, any screen.

What the tests prove and do not prove: they run the Phase 01 migrations and this one unchanged on isolated PostgreSQL, with stand-in existing tables. They cover the flag, the stored facts, the snapshot rules, idempotency and conflict, append-only, permissions, review status, the summary, the learner read, account removal, applying twice, and the rollback. Deliberately breaking the migration (removing the append-only trigger, taking the snapshot from today, removing the flag check, accepting a conflicting repeat, ignoring the guardian rule) made the matching tests fail; removing the explicit permission revoke on the writer did not, because browser roles are also denied usage of the private schema, so that layer is not tested on its own. Integration with the real tables and functions, and with any real writer, is not proven.

## 6. Slice B as built (2026-12-04)

Migration `20261204150000_league_ledger_adapters.sql` with rollback `supabase/rollback/league_ledger_adapters.sql` and test `lib/core/league-ledger-adapters-sql.test.ts`. Not applied anywhere and not run on real data. It reads the existing assignment attempts and responses, and the challenge attempts and responses, and writes them to the slice A ledger **only when an administrator applies the backfill**. It changes no existing table, function, policy or trigger.

- **Functions:** `quizbox_league.ledger_source_rows()` (read-only; the one definition of what each source says, with a skip reason where a row must not be written), and for administrators `league_ledger_backfill_preview` (counts), `league_ledger_backfill_apply(confirm, limit)` (batched through the slice A writer, so idempotent and snapshotting) and `league_ledger_reconcile` (ledger against source, counts).
- **Built on the register's recommended defaults, not on owner decisions** (OD-07, OD-14 and R-21 are still open): an unanswered question is skipped and counted, not written; ASSESSMENT-mode assignments are CONTROLLED, PRACTICE-mode SELF_PACED, challenges COMPETITION (stored as facts, not weighed); independence is UNKNOWN; the snapshot comes from the League's own enrolment (R-21 default). OD-14 (minimum cohort size) does not affect this slice, it belongs to the ranking read.
- **Skipped and counted, never rewritten:** unanswered questions; a row whose marks are negative, more than the question was worth, or zero on a correct answer; answers in an attempt that is not submitted; challenge attempts that are expired or unsubmitted.
- **Known limits of the evidence:** the challenge engine keeps one duration per attempt and no question version, so challenge rows carry neither; a response time of 0 is stored as unknown; a question version is filled only for assignment answers, and only where the version pinned on the assignment exists in `question_versions`; history before a learner's enrolment carries no snapshot.
- **Reconcile** reports, per source: rows missing from the ledger, rows whose outcome or marks the source has since changed, rows whose source is gone, attempts whose recorded score disagrees with their answers, and (assignments) questions asked that have no response row. It never changes the ledger.
- **Not built:** the live adapters (nothing writes when a learner submits; that needs deferred triggers on the existing attempt tables, a separate slice with its own review because a failing trigger must never break a learner's submission); the sponsor, inter-school, mock and practice sources (no data, R-03); corrections that reference an earlier row; any ranking read or screen.
- **Scale:** each batch recomputes the source view; fine for the current volume (hundreds to thousands of rows), to be revisited before a large production backfill.

What the tests prove and do not prove: 20 tests on isolated PostgreSQL with the League migrations unchanged and stand-in source tables. They cover the flags, permissions, the preview counts, confirmation and batch size, batching and idempotency, the stored facts, the snapshot rules, the audit log, that the source tables are not changed, the reconcile findings and the rollback. Deliberately breaking the migration (counting unsubmitted attempts, writing unanswered or inconsistent rows, counting expired challenges, dropping the confirmation or the administrator check, dropping the already-written filter, ignoring the practice mode, storing 0 seconds, taking the wrong question version, ignoring an outcome or a marks difference in the reconcile) made the matching tests fail. Real tables, real data and the Preview and Production behaviour are not proven.

## 7. Slice C as built (2026-12-04)

Migration `20261204160000_league_ledger_live_challenge.sql` with rollback `supabase/rollback/league_ledger_live_challenge.sql` and test `lib/core/league-ledger-live-sql.test.ts`. Not applied anywhere. It is the first change in the programme to an **existing** table: one `AFTER UPDATE OF submitted_at` trigger on `public.challenge_attempts`, restricted by `WHEN` to the change from not submitted to submitted and not expired (the single place `challenge_submit` writes it, after the answers are stored).

- **Why the trigger and not an edit of `challenge_submit`:** the function is long and owned by the challenge engine; a trigger leaves it byte for byte unchanged and can be dropped without touching it.
- **Isolation, by design:** off behind its own flag `flags.league_ledger_live`; one exception block around everything; a failure rolls back that attempt's ledger rows together, is logged in `ledger_live_failures`, and never reaches the learner; if the log write fails that is swallowed too. Nothing is lost: the slice B reconcile shows the attempt as missing and the backfill writes it.
- **One rule, two readers:** `ledger_challenge_rows(attempt)` (live) and the challenge branch of `ledger_source_rows()` (backfill) are written separately because the backfill reader scans every attempt. A test requires that they return identical rows for the same attempt, and that the backfill then finds nothing left to write for it. **If either is changed, change both.**
- **Same defaults as slice B** (unanswered not written, COMPETITION, independence UNKNOWN, snapshot from the League's own enrolment). OD-07, OD-14 and R-21 are still open.
- **Not built:** the live writer for assignment attempts (the larger source: it needs the same trigger on `public.attempts`, whose submit paths are several and have been redefined, so it needs its own reading and slice), and for any other source.
- **Known limits:** the trigger's cost per submission with the flag off is one call and one flag read (not measured on real data); the live path writes at submission time (`occurred_at` = submission), which is the same instant the backfill would use.

What the tests prove and do not prove: 17 tests on isolated PostgreSQL. They prove: off means no ledger write and no failure; the answered questions are written when a learner submits, with no access of their own to the League schema; the two readers agree; expired and repeat submissions write nothing; the trigger fires once; a ledger fault (including a fault on the second row, and a fault in the failure log itself) leaves the submission, its answers and its score untouched and rolls the attempt's rows back; the failure is visible to administrators only; the missed attempts are found by the reconcile and written by the backfill; switching the flag off stops writes; the migration applies twice and rolls back cleanly. Deliberately breaking it (no exception block, an unprotected failure log, the live flag ignored, firing on every update, writing unanswered rows, reading other attempts, no administrator check) made tests fail. Four breakages were **not** caught, for stated reasons: ignoring the ledger flag and including expired attempts are covered again by the writer and the reader themselves; granting the failure table to browsers and removing `security definer` from the trigger are caught by nothing because the test's stand-in submit already runs as the owner and the browser roles have no usage of the private schema. The real `challenge_submit` and real tables were not exercised.
