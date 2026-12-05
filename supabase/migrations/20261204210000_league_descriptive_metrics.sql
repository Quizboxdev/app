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
begin;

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

-- One learner's descriptive metrics. p_from and p_to are inclusive UTC dates of the evidence (null: no bound). Reads only; no access check here (the public function does it).
--   overall / by_kind / by_source blocks, each:
--     rows, answered, correct, incorrect, unanswered, marks_awarded, marks_available, accuracy_pct, answered_marks_available, accuracy_answered_pct,
--     unique_questions_answered, unique_families_answered, repeat_answers, answers_without_question, active_days, sessions, first_answer_at, last_answer_at
--   disclosure: rows_in_range, excluded_rows (left out), flagged_rows (kept), rows_without_attempt_link, counted rows by independence and by evidence quality.
create or replace function quizbox_league.descriptive_metrics(p_learner uuid, p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
  zero constant jsonb := jsonb_build_object('rows', 0, 'answered', 0, 'correct', 0, 'incorrect', 0, 'unanswered', 0, 'marks_awarded', 0, 'marks_available', 0, 'accuracy_pct', null,
    'answered_marks_available', 0, 'accuracy_answered_pct', null, 'unique_questions_answered', 0, 'unique_families_answered', 0, 'repeat_answers', 0, 'answers_without_question', 0,
    'active_days', 0, 'sessions', 0, 'first_answer_at', null, 'last_answer_at', null);
begin
  if p_from is not null and p_to is not null and p_from > p_to then raise exception 'LG_RANGE_INVALID' using errcode = '22023'; end if;
  with e as (
    select l.id, l.source, l.evidence_quality, l.independence, l.outcome, l.marks_awarded, l.marks_available, l.question_id, l.occurred_at,
           (l.occurred_at at time zone 'UTC')::date as d,
           coalesce(st.integrity_status, 'UNREVIEWED') as integrity_status,
           f.family_key,
           coalesce(w.attempt_id, w.challenge_attempt_id) as session_id,
           (case when l.source = 'PRACTICE' then 'practice' when l.source in ('CHALLENGE', 'SPONSOR', 'INTERSCHOOL') then 'competition' else 'assessment' end) as kind
      from quizbox_league.evidence_ledger l
      join quizbox_league.evidence_with_family f on f.ledger_id = l.id and f.learner_user_id = p_learner
      left join quizbox_league.evidence_with_attempt w on w.ledger_id = l.id and w.learner_user_id = p_learner
      left join lateral (select x.integrity_status from quizbox_league.evidence_status_events x where x.ledger_id = l.id order by x.seq desc limit 1) st on true
     where l.learner_user_id = p_learner
       and (p_from is null or (l.occurred_at at time zone 'UTC')::date >= p_from)
       and (p_to is null or (l.occurred_at at time zone 'UTC')::date <= p_to)
  ), c as (select * from e where integrity_status <> 'EXCLUDED'),
  k as (select c.*, g.grp from c cross join lateral unnest(array['overall', 'kind:' || c.kind, 'source:' || c.source]) as g(grp)),
  agg as (
    select grp, count(*) as "rows",
           count(*) filter (where outcome <> 'UNANSWERED') as answered,
           count(*) filter (where outcome = 'CORRECT') as correct,
           count(*) filter (where outcome = 'INCORRECT') as incorrect,
           count(*) filter (where outcome = 'UNANSWERED') as unanswered,
           coalesce(sum(marks_awarded), 0) as marks_awarded,
           coalesce(sum(marks_available), 0) as marks_available,
           coalesce(sum(marks_awarded) filter (where outcome <> 'UNANSWERED'), 0) as answered_marks_awarded,
           coalesce(sum(marks_available) filter (where outcome <> 'UNANSWERED'), 0) as answered_marks_available,
           count(distinct question_id) filter (where outcome <> 'UNANSWERED') as unique_questions_answered,
           count(distinct family_key) filter (where outcome <> 'UNANSWERED') as unique_families_answered,
           count(*) filter (where outcome <> 'UNANSWERED' and question_id is not null) as answered_with_question,
           count(*) filter (where outcome <> 'UNANSWERED' and question_id is null) as answers_without_question,
           count(distinct d) filter (where outcome <> 'UNANSWERED') as active_days,
           count(distinct session_id) as sessions,
           min(occurred_at) filter (where outcome <> 'UNANSWERED') as first_answer_at,
           max(occurred_at) filter (where outcome <> 'UNANSWERED') as last_answer_at
      from k group by grp
  ), blocks as (
    select grp, jsonb_build_object('rows', "rows", 'answered', answered, 'correct', correct, 'incorrect', incorrect, 'unanswered', unanswered,
             'marks_awarded', marks_awarded, 'marks_available', marks_available,
             'accuracy_pct', (case when marks_available > 0 then round(marks_awarded / marks_available * 100, 2) end),
             'answered_marks_available', answered_marks_available,
             'accuracy_answered_pct', (case when answered_marks_available > 0 then round(answered_marks_awarded / answered_marks_available * 100, 2) end),
             'unique_questions_answered', unique_questions_answered, 'unique_families_answered', unique_families_answered,
             'repeat_answers', answered_with_question - unique_questions_answered, 'answers_without_question', answers_without_question,
             'active_days', active_days, 'sessions', sessions, 'first_answer_at', first_answer_at, 'last_answer_at', last_answer_at) as b
      from agg
  )
  select jsonb_build_object(
    'learner_user_id', p_learner,
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'day_basis', 'UTC'),
    'overall', coalesce((select b from blocks where grp = 'overall'), zero),
    'by_kind', coalesce((select jsonb_object_agg(substr(grp, 6), b) from blocks where grp like 'kind:%'), '{}'::jsonb),
    'by_source', coalesce((select jsonb_object_agg(substr(grp, 8), b) from blocks where grp like 'source:%'), '{}'::jsonb),
    'disclosure', jsonb_build_object(
      'rows_in_range', (select count(*) from e),
      'excluded_rows', (select count(*) from e where integrity_status = 'EXCLUDED'),
      'flagged_rows', (select count(*) from c where integrity_status = 'FLAGGED'),
      'rows_without_attempt_link', (select count(*) from c where session_id is null),
      'by_independence', coalesce((select jsonb_object_agg(independence, n) from (select independence, count(*) n from c group by 1) z), '{}'::jsonb),
      'by_evidence_quality', coalesce((select jsonb_object_agg(evidence_quality, n) from (select evidence_quality, count(*) n from c group by 1) z), '{}'::jsonb))) into r;
  return r;
end $fn$;

-- The caller's own metrics, a guardian's with consent (can_view_progress), or an administrator's. Anyone else gets an empty object (the same convention as league_evidence_for), so the answer
-- never says whether the learner has evidence.
create or replace function public.league_metrics_for(p_learner uuid, p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_descriptive_on();
  if p_learner is null or not quizbox_league.sees_all(p_learner) then return '{}'::jsonb; end if;
  return quizbox_league.descriptive_metrics(p_learner, p_from, p_to);
end $fn$;

revoke all on function quizbox_league.require_descriptive_on(), quizbox_league.descriptive_metrics(uuid, date, date) from public, anon, authenticated;
revoke all on function public.league_metrics_for(uuid, date, date) from public, anon, authenticated;
grant execute on function public.league_metrics_for(uuid, date, date) to authenticated;

commit;
notify pgrst, 'reload schema';
