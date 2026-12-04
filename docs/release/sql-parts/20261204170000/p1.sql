-- QuizBox Academic League, Phase 02 (slice D): the corrected attempt reader and the live writer for assignment, practice, sponsor and mock attempts (third part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- Two things, found by the submit-path study (docs/academic-league/ASSIGNMENT_SUBMIT_MAP.md, risk R-26):
--   1. THE READER IS CORRECTED. The slice B assignment reader joined only attempts that have an assignment, labelled every one of them ASSIGNMENT, took the available marks from the assignment's question list, and
--      read an answer held in selected_value as unanswered. quizbox_league.ledger_attempt_rows(attempt) replaces it: it keeps every submitted attempt, decides the source from what the attempt really is
--      (sponsor competition, mock exam, self practice, teacher or scheduled assignment), takes the marks from the question snapshot the attempt was graded against, and calls a question answered when it was graded.
--      quizbox_league.ledger_source_rows() now uses it, so the preview, the backfill and the reconcile of slice B all read the corrected facts. Their signatures do not change.
--   2. THE LIVE WRITER. One AFTER UPDATE OF status trigger on public.attempts writes the answers of an attempt to the evidence ledger when it becomes submitted, exactly as the backfill would.
-- This is the second change to an EXISTING table in the League programme (the first is the challenge trigger of slice C). No existing function, column, policy or grant changes: qb_submit_attempt and its
-- budget wrapper are NOT edited. The trigger fires after the answers are graded and the score is set (qb_submit_attempt sets the score first and the status in a second statement).
-- Ships OFF behind its OWN flag, flags.league_ledger_live_attempts (it also needs flags.league_evidence_ledger and flags.league_hierarchy). It is separate from flags.league_ledger_live (challenges) on purpose:
-- attempts carry far more traffic than challenges, so the owner can switch them on one after the other. With the flag off the trigger does nothing and a submission behaves exactly as before.
-- THE ONE RULE (as in slice C): A LEARNER'S SUBMISSION MUST NEVER FAIL OR SLOW DOWN BECAUSE OF THE LEDGER. The trigger only fires on the change to submitted; everything it does sits in one exception block; an error rolls
-- back the ledger rows of THAT attempt together and is logged in quizbox_league.ledger_live_failures (source ATTEMPT); a failure to log is swallowed too. A missed attempt shows as missing_from_ledger in
-- league_ledger_reconcile and is written by league_ledger_backfill_apply.
-- Decisions, on the defaults recommended in the register and NOT yet confirmed by the owner (OD-07, OD-14, R-21), unchanged from slice B except where said:
--   * source: SPONSOR when the assessment carries a competition snapshot; MOCK for a mock exam; PRACTICE for self practice; ASSIGNMENT for a teacher or scheduled assignment. An attempt that is none of these is
--     NOT written and is counted as UNCLASSIFIED in the preview (the reader never guesses).
--   * quality (a stored fact, not a ranking weight): sponsor COMPETITION; assignment in mode ASSESSMENT CONTROLLED, in mode PRACTICE SELF_PACED; self practice and mock SELF_PACED; a scheduled assignment (no assignment
--     row, its mode is not read) UNKNOWN. Independence is UNKNOWN for all of it.
--   * a question is evidence only when it was graded (is_correct is not null). Never graded and never answered is UNANSWERED; an answer present but not graded is NOT_GRADED; both are skipped and counted.
--   * marks available come from assessment_questions.marks_snapshot (what the attempt was graded against), then the assignment's list, then 1.
-- If the slice B backfill was ALREADY applied somewhere, its ASSIGNMENT rows for sponsor, mock and practice attempts sit under the wrong source. The preview reports them (rows_under_another_source) and the apply refuses
-- to run (LG_SOURCE_MISMATCH) until an administrator has dealt with them. Nothing has been applied on Preview or Production as this is written.
-- reconcile output changes shape: one object per source (ASSIGNMENT, PRACTICE, SPONSOR, MOCK, CHALLENGE, UNCLASSIFIED) with the same seven counts, plus attempts and challenge_attempts. No screen reads it yet.
-- Not built: any screen, any ranking, the other sources (INTERSCHOOL). Not applied anywhere.
-- Rollback: supabase/rollback/league_ledger_live_attempts.sql (drops the trigger, the new functions and the flag, and puts the slice B and C functions back; evidence already written stays in the ledger).


-- The reader assumes these columns. If a real database lacks one, stop here and say which, instead of installing a trigger that would only log failures.
do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('assessments','reference_type'), ('assessments','competition_snapshot_id'), ('assessment_questions','marks_snapshot'), ('assessment_questions','question_version_snapshot'),
                 ('attempts','assessment_id'), ('attempts','assignment_id'), ('attempts','allocation_id'), ('attempts','scheduled_assignment_id'), ('attempts','student_user_id'), ('attempts','status'),
                 ('responses','attempt_id'), ('responses','selected_answer'), ('responses','selected_value'), ('responses','is_correct'), ('responses','marks_awarded'), ('responses','response_seconds'), ('responses','answered_at'),
                 ('assignments','mode')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.ledger_live_failures') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204160000_league_ledger_live_challenge.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_ledger_live_attempts', 'false', 'Academic League: write assignment, practice, sponsor and mock answers to the evidence ledger when an attempt is submitted (needs flags.league_evidence_ledger)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');
