-- QuizBox Academic League, Phase 03 prerequisite (slice G0): a question nobody answered is evidence of 0 (seventh part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- Owner decision OD-17 (2026-12-04): an unanswered question is graded 0. Plan 8.2 requires unanswered required questions to follow a published rule, and a score must not rise because hard questions were skipped.
-- Until now every ledger reader SKIPPED unanswered questions and only counted them (slices B and D), so the ledger could not give the denominator a mastery score needs. This migration changes that, with NO change to
-- any table, trigger, policy or grant of the live app:
--   * quizbox_league.ledger_attempt_rows() (slices D and F) now also emits, for every SUBMITTED attempt, (a) an answer row that was saved blank as outcome UNANSWERED, 0 marks, and (b) every question of the attempt's
--     assessment that has NO response row at all, as outcome UNANSWERED, 0 marks of the marks it was worth (assessment_questions.marks_snapshot, else the assignment list, else 1), reference '<attempt id>:<question id>'.
--     All sources and qualities, practice included: an attempt is graded on all of its questions, and the evidence-quality label (SELF_PACED and so on) stays on the row, so a policy can still leave practice out.
--     The time of such a row is the time the attempt was submitted; an attempt with no submit time is skipped as NO_TIME. A question the learner never reached is treated as unanswered, as the attempt's own score does.
--   * quizbox_league.ledger_challenge_rows() (slice C) now takes no attempt to mean all of them, and a challenge question with no chosen option is written as UNANSWERED (marks 0 of 1). ledger_source_rows() (slice B)
--     is now just the two readers joined, so the challenge rule is written ONCE (it was written twice before).
--   * the backfill preview reports would_write_unanswered; apply and reconcile need no change (they read the same rows). skipped_unanswered stays in the output and is 0 from now on.
--   * quizbox_league.evidence_with_attempt: a private read-time view that links every ledger row to its attempt (or challenge attempt), assessment and assignment. Phase 03 compares like with like by assessment
--     and needs it. Nothing is stored: the link is read from the row's own reference.
-- What an unanswered row is NOT: independence is UNKNOWN (nothing was observed), so a later rule that keeps only INDEPENDENT answers must keep an attempt's unanswered rows WITH its answered rows, never on their own, or
-- skipping would again be free (noted for Phase 03 slice I). A question that is in the ledger as unanswered is never rewritten if the learner later answers it: the attempt is submitted, the evidence is final.
-- Limits, stated plainly:
--   * evidence already written by slices B to D keeps what it has; the missing unanswered rows are added by the next backfill apply (reconcile shows them as missing_from_ledger) or by the live writers for new attempts;
--   * the attempt's question list is read from assessment_questions, the snapshot the attempt was graded against. An attempt that showed fewer questions than that list (if the app ever does that) would be given extra zeros;
--     the existing reconcile figure attempts.unrecorded_questions and the owner-run attempt-map check are the way to see it before turning the live writer on;
--   * a challenge question with no response row at all is not seen (only the questions that have a response row are known).
-- Not applied anywhere as this is written. Rollback: supabase/rollback/league_ledger_unanswered.sql (puts the slice B, C, D and F readers and the preview back and drops the view; rows already written stay: the ledger is append-only).


do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('assessment_questions','assessment_id'), ('assessment_questions','question_id'), ('assessment_questions','marks_snapshot'), ('assessment_questions','question_version_snapshot'),
                 ('responses','id'), ('responses','attempt_id'), ('responses','question_id'), ('attempts','id'), ('attempts','assessment_id'), ('attempts','assignment_id'), ('attempts','submitted_at'),
                 ('challenge_responses','chosen_index')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.revision_capture_windows') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204190000_league_response_revisions.sql first'; end if;
end $chk$;
