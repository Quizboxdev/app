-- QuizBox Academic League, Phase 03 (slice G): descriptive metrics over the evidence ledger (first part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; plan sections 8.1 and 8.2).
-- Adds, in a read-only way and with NO change to any existing table, function, trigger, policy or grant, and NO write of any kind:
--   * quizbox_league.descriptive_metrics(learner, from, to)   the figures a learner's evidence supports, as one jsonb document: totals, correct, incorrect, unanswered, aggregate accuracy with its denominator,
--     unique questions against repeated answers, active days, sessions, per source and per kind (practice, competition, assessment);
--   * public.league_metrics_for(learner, from, to)             the caller's own metrics, a guardian's with consent, or an administrator's (the same visibility rule as league_evidence_for).
-- Ships OFF behind its own flag, flags.league_scoring_descriptive (it also needs the ledger flags). Flag off: the function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.1):
--   * Accuracy is MARKS over MARKS, never an average of session percentages: accuracy_pct = round(sum(marks_awarded) / sum(marks_available) * 100, 2). The denominator is always returned beside it.
--     Fixture: assessments of 10 of 10, 60 of 100 and 40 of 50 give 110 / 160 = 68.75, not 80.
--   * Unanswered questions are in the denominator (decision OD-17, slice G0). accuracy_answered_pct (marks over marks of the ANSWERED rows only) is returned beside it so a reader can see both.
--   * "Average practice accuracy" and "average competition score" are the aggregate over those sources, not an average of averages.
--   * A row whose latest review says integrity EXCLUDED is left out and counted in the disclosure. A FLAGGED row stays in until a reviewer excludes it, and is counted in the disclosure. Eligibility for RANKING is a
--     different question and is decided by the scoring policy (slice I), not here: these are descriptive figures of what the learner did.
--   * Unique questions answered counts distinct questions among ANSWERED rows; repeat_answers is the answered rows that had a question, minus those distinct questions. unique_families_answered counts distinct question
--     families (slice E), so a copy of a question is not a new question.
--   * Active days are distinct UTC dates of ANSWERED rows (a question left blank, or never reached, is not learning activity). Sessions are distinct submitted attempts (practice, assignment, mock, sponsor) or challenge
--     attempts with at least one ledger row.
-- Limits, stated plainly: the ledger only holds SUBMITTED attempts, so "total sessions" including abandoned ones cannot come from it; competitions entered, won and curriculum coverage need other tables and are later slices;
-- days are UTC, not the learner's local day; rows whose source reference cannot be linked to an attempt are counted in the totals but not in sessions, and the count is returned (rows_without_attempt_link).
-- Rollback: supabase/rollback/league_descriptive_metrics.sql (drops the two functions and the flag; nothing else changes).


do $chk$
begin
  if to_regclass('quizbox_league.evidence_with_attempt') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204200000_league_ledger_unanswered.sql first'; end if;
  if to_regclass('quizbox_league.evidence_with_family') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204180000_league_question_families.sql first'; end if;
  if to_regclass('quizbox_league.evidence_status_events') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204140000_league_evidence_ledger.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_descriptive', 'false', 'Academic League: descriptive metrics (totals, accuracy with denominator, unique questions, active days) over the evidence ledger')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- The ledger flags and this one, and a signed-in active user.
create or replace function quizbox_league.require_descriptive_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_ledger_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_descriptive'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;
