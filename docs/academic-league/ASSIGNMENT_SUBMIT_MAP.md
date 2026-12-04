# Map of how assignment attempts are submitted (Phase 02, read-only study)

**Status: a map and a list of findings, not a design and not a change.** Nothing here alters code, a migration or a flag. It was made on 2026-12-04 by reading the migration files in `supabase/migrations/` and the app code, to decide how to write a **live** assignment writer for the evidence ledger (the challenge writer is slice C, `PHASE_02_DESIGN_NOTES.md` section 7).

**Update (slice D):** findings 3 to 5 and 7 in section 5 are acted on by slice D (`PHASE_02_DESIGN_NOTES.md` section 8), built and not applied. The section 6 proposal differs in one point: the live writer has its own flag, `flags.league_ledger_live_attempts`.

**What this study can and cannot know.** It reads the migration **files**. The live Preview and Production databases hold function copies that were made and edited by later migrations (section 2), so the files are not proof of what runs. A read-only script that reads the live shape (names, hashes of function bodies, trigger definitions, counts) is ready for the owner: `Content\Academic League\db-checks\league-attempt-map-check.ps1` (outside the repository, aggregates only). Every statement below marked **(files)** is from the files; nothing is marked verified against a live database.

## 1. One choke point, many kinds of attempt

Every attempt that has a score goes through **one** submit function. The app calls only these (no code in `app/`, `lib/` or `components/` writes `attempts` or `responses` directly):

| App call (`lib/api/`) | Function | What it does to attempts and responses |
|---|---|---|
| `assessment.ts` `qb_start_attempt` | `qb_start_attempt` | inserts the attempt (`in_progress`) |
| `scheduled-assignments.ts` `qb_start_scheduled_attempt` | `qb_start_scheduled_attempt` | calls `qb_start_attempt(assessment, null, null, ...)`, so the attempt starts **with no assignment and no class**, then sets `allocation_id` and `scheduled_assignment_id` on it |
| `assessment.ts` `qb_save_response` | `qb_save_response` | inserts or updates a response (`selected_answer`, `selected_value`, `status = 'saved'`); **not graded yet** |
| `assessment.ts` `qb_save_practice_response` | `qb_save_practice_response` | for practice, grades at save time (`is_correct`, `marks_awarded`) |
| `assessment.ts` `qb_complete_attempt` | `qb_complete_attempt` → `qb_submit_attempt` | grades, scores, finishes the attempt, writes `assessment_results`, the gradebook and `learning_events` |

Sponsor competitions also finish through `qb_complete_attempt` (`quizbox_competition`, reason `competition_submit`). I found no other place that sets an attempt to submitted. **(files)**

## 2. What `qb_submit_attempt` does, in order **(files, 20261002170000)**

1. Locks the attempt row, checks ownership, and returns early (idempotent) if it is already `submitted`, `auto_submitted` or `completed`.
2. Reads the questions from `assessment_questions` (the snapshot of text, correct answer and `marks_snapshot`), left-joined to `responses`.
3. For each question: a question with no response row, or a blank `selected_answer` **and** a null `selected_value`, is **unanswered** (counted, `continue`, the response row is **not** updated). Otherwise it is graded with `qb_grade_response(...)` and the response row is updated with `correct_answer`, `is_correct`, `marks_awarded`, `status = 'finalized'`.
4. Inserts or updates `assessment_results` (counts and score).
5. **First update of `attempts`**: `submitted_at`, `score`, `total_marks`, `percentage`, the counts, `passed`, `submission_reason`. The status is still `in_progress`.
6. **Second update of `attempts`** (a separate statement): `status = 'submitted'`.
7. Writes the gradebook row. `qb_complete_attempt` then writes `learning_events`, mastery and XP.

So at the moment `status` becomes `submitted`, the responses are already graded and the score is set.

### The live functions are not the files

`20261002173000_failed_operation_budget_boundary.sql` copies each public function to `quizbox_private.core_<name>` (via `pg_get_functiondef`) and replaces the public one with a budget wrapper that **catches every exception and returns a 400 payload**. `20261120120000_xp_only_for_answers.sql` then edits the live `core_qb_complete_attempt` in place. **The text of `core_qb_submit_attempt` and `core_qb_complete_attempt` exists only in the databases.** What I described above is what the file version does; the live copy could differ (script check M-01, M-02).

## 3. Triggers already on the two tables **(files)**

| Table | Trigger | When | Purpose |
|---|---|---|---|
| `attempts` | `qb_ops_attempts` | after insert or update of `submitted_at` | operations audit |
| `attempts` | `immutable_attempt_context` | before update | keeps the market context unchanged |
| `attempts` | `market_attempt_guard` | before insert | market gate |
| `attempts` | `competition_attempt_capture` | after insert | records a sponsor competition participation; **can raise** |
| `attempts` | `attempts_mock_entitlement` | before insert | mock exam entitlement; **can raise** |

There is precedent for a trigger on `update of submitted_at` (`qb_ops_attempts`) and for an isolated trigger that must never fail the operation (`mk_purchases_mock_enrol`, which swallows its errors). `responses` has none (script check M-03 reads the live list).

## 4. Kinds of attempt that all end in the same function

| Kind | How to tell (files) | Ledger source it would be |
|---|---|---|
| Teacher assignment, ASSESSMENT mode | `assignments.mode = 'ASSESSMENT'` | ASSIGNMENT, CONTROLLED |
| Teacher assignment, PRACTICE mode | `assignments.mode = 'PRACTICE'` | ASSIGNMENT, SELF_PACED |
| Scheduled assignment | `attempts.allocation_id is not null`; **`assignment_id` is null** (it starts from the assessment, not an assignment) | ASSIGNMENT; its mode is on the scheduled assignment or the assessment, which the reader does not read today |
| Self practice (quick practice, study mode, staff practice) | `assessments.reference_type = 'SELF_PRACTICE'`, created without an assignment | PRACTICE, SELF_PACED |
| Sponsor competition | `assessments.competition_snapshot_id is not null` | SPONSOR, COMPETITION |
| Mock exam | `assessments.reference_type = 'MOCK_EXAM'` | MOCK |

Scheduled attempts start with a null assignment (above), so the column must have been made nullable after creation (it was `not null`; that change is not in the migration files). Whether self-practice attempts also have no assignment is not visible in the files. Script checks M-05, M-06 and M-11 read the live nullability and count them.

## 5. Findings: what this means for the live writer

1. **The trigger point is clear.** An `AFTER UPDATE OF status ON public.attempts` trigger with `WHEN (old.status is distinct from 'submitted' and new.status = 'submitted')` fires after grading and after the score is set, once per attempt, whatever the caller (`qb_complete_attempt`, the competition path, the scheduled path), and without editing any of the copied functions. Triggering on `submitted_at` would fire one statement earlier, while `status` is still `in_progress`. Either works; `status` is the clearer signal.
2. **Isolation matters more here than on challenges.** The submit runs inside the budget wrapper, which turns any exception into a 400 result: a failing ledger trigger would make a learner's finished paper appear to fail. The slice C pattern (flag off by default, whole body in one exception block, per-attempt rollback, private failure log, the backfill and reconcile as the safety net) applies unchanged.
3. **The source classification in slice B is too coarse (a defect to correct before the live writer).** The slice B reader labels every submitted attempt that has an assignment as `ASSIGNMENT`, with quality from `assignments.mode`. That is wrong for sponsor competition attempts (should be SPONSOR) and mock exam attempts (MOCK), and it **misses every attempt that has no assignment**: scheduled-assignment attempts for certain (they start with a null assignment) and, probably, self-practice attempts (inner join on `assignments`). Nothing wrong is written until someone applies the backfill; but the preview would mislabel and under-count.
4. **The slice B reader may call answered questions "unanswered" (a defect).** It treats `selected_answer is null` as unanswered. The submit function treats a response as answered when `selected_answer` is not blank **or `selected_value` is not null**, and grades it. A graded response for a non-single-choice answer type (stored in `selected_value`) would be skipped by the reader as UNANSWERED. The stand-in tables in the slice B test have no `selected_value`, so the test could not show it. The safer rule is the one the submit function itself creates: an answered response has `is_correct` not null; an unanswered one is never updated (script check M-09 counts the rows that would be affected).
5. **Marks come from the question snapshot, not the assignment.** The submit function takes marks from `assessment_questions.marks_snapshot`. Slice B takes the available marks from `assignment_question_versions.marks`. At publish time both are copied from the same `questions.marks`, so they should agree for teacher assignments, but self practice and mock exams have no `assignment_question_versions` rows. The reader should use the snapshot (script check M-10 counts disagreements).
6. **Unanswered questions have no usable response row** (confirmed by the file logic and the Production follow-up, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4). Still not written, by the OD-07 default.
7. **A live reader for one attempt must give the same rows as the backfill reader.** Slice C added a test for that on challenges; the assignment pair needs the same test, and because the reader changes (points 3 to 5) both must change together.
8. **A time-of-write caveat.** `occurred_at` for assignment evidence in slice B is `responses.answered_at`. `qb_save_response` overwrites it with `now()` on every re-save (and resets `is_correct` and `marks_awarded`), so it is the time of the **last** edit of that answer, not the first. A live writer firing at submit time sees the same value, so the two agree; whether last edit is the right time for evidence is a question for the ranking rules, not decided here.

## 6. Proposed next slice (not built; for the owner to approve)

**Slice D**, one migration, off by default behind the same `flags.league_ledger_live`:
1. A corrected reader (new function; the unapplied slice B function is replaced by `create or replace`): classify by `reference_type`, `competition_snapshot_id` and `mode`, include attempts without an assignment, take marks from `assessment_questions.marks_snapshot`, treat answered as `is_correct is not null`.
2. The live trigger on `attempts`, isolated exactly as slice C, using one-attempt reader that must equal the backfill reader (test).
3. Tests on stand-ins that include `selected_value`, `assessment_questions`, `reference_type`, a competition snapshot, a mock assessment, and attempts without an assignment (scheduled and self practice).

**Before building slice D:** the owner runs `league-attempt-map-check.ps1` on Preview and on Production (read-only). It answers what the files cannot: whether the live `core_qb_submit_attempt` matches the file, which triggers really exist, how many attempts of each kind there are, how many responses would be mis-read, and whether the marks sources agree. If the live function differs, slice D follows the live one.

## 7. Open questions this study could not close

- The live definitions of `core_qb_submit_attempt` and `core_qb_complete_attempt` (script M-01, M-02).
- Whether self-practice attempts have no assignment, and how many attempts of each kind exist (M-06, M-07, M-11).
- Whether any live trigger on `attempts` or `responses` is not in the files (M-03).
- The real nullability and column list of `attempts`, `responses` and `assessments` (M-05).
- Whether anything outside the repository (a script, a cron job, the SQL editor) writes attempts. I found none in the repository.
