-- Academic League Phase 10, slice F: the academic passport's practice and competition activity (read only).
-- For each academic period, returns how much the learner answered in each kind of activity (practice, assignments, competitions, mock exams) and how it went, from the
-- append-only evidence ledger. This is a record of activity, not a score: it is not the official index, applies no policy and is never used for ranking.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress (quizbox_league.sees_all, as the cabinet and passport).
-- Rows an integrity review has FLAGGED or EXCLUDED are left out silently, so the learner is not shown the state of a review. Not returned: sources, references, questions, response times, review reasons, other learners.
-- Not in this slice: growth, curriculum coverage, interventions, historical rankings, sharing and verification.
-- Closed until the owner enables flags.league_passport_activity_v1 (which also needs the hierarchy and evidence ledger flags).
-- Rollback: supabase/rollback/league_passport_activity.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_passport_activity_v1', 'false'::jsonb,
       'Academic League: practice, assignment, competition and mock exam activity in the learner''s academic passport, from the evidence ledger (needs the hierarchy and evidence ledger flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_passport_activity_v1' and scope_type = 'global');

create or replace function quizbox_league.require_passport_activity_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_passport_activity_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_evidence_ledger'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- Streams: PRACTICE, ASSIGNMENT, COMPETITION (challenges, sponsor and inter-school competitions) and MOCK. A term is the academic period the ledger row was written in; rows with no period are kept together
-- under a null period, listed last. "answered" is correct plus incorrect; "accuracy_pct" is marks awarded over marks available of the rows that were answered, or null when there are none.
create or replace function public.league_passport_activity(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare result jsonb;
begin
  perform quizbox_league.require_passport_activity_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'periods', '[]'::jsonb, 'counts', null);
  end if;
  with rows_ as (
    select l.period_id, l.outcome, l.marks_awarded, l.marks_available, (l.occurred_at at time zone 'UTC')::date as day,
           case l.source when 'PRACTICE' then 'PRACTICE' when 'ASSIGNMENT' then 'ASSIGNMENT' when 'MOCK' then 'MOCK' else 'COMPETITION' end as stream
    from quizbox_league.evidence_ledger l
    where l.learner_user_id = p_learner
      and coalesce((select s.integrity_status from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1), 'UNREVIEWED') not in ('FLAGGED', 'EXCLUDED')
  ), by_stream as (
    select r.period_id, r.stream,
           count(*) filter (where r.outcome <> 'UNANSWERED') as answered,
           count(*) filter (where r.outcome = 'CORRECT') as correct,
           count(*) filter (where r.outcome = 'INCORRECT') as incorrect,
           count(*) filter (where r.outcome = 'UNANSWERED') as unanswered,
           sum(r.marks_awarded) filter (where r.outcome <> 'UNANSWERED') as got,
           sum(r.marks_available) filter (where r.outcome <> 'UNANSWERED') as avail,
           count(distinct r.day) as active_days
    from rows_ r group by r.period_id, r.stream
  ), per as (
    select b.period_id, p.academic_year, p.term, p.starts_on,
           jsonb_agg(jsonb_build_object(
             'stream', b.stream, 'answered', b.answered, 'correct', b.correct, 'incorrect', b.incorrect, 'unanswered', b.unanswered,
             'accuracy_pct', case when coalesce(b.avail, 0) > 0 then round(b.got * 100 / b.avail, 1) end, 'active_days', b.active_days
           ) order by case b.stream when 'PRACTICE' then 1 when 'ASSIGNMENT' then 2 when 'COMPETITION' then 3 else 4 end) as streams
    from by_stream b left join quizbox_league.academic_periods p on p.id = b.period_id
    group by b.period_id, p.academic_year, p.term, p.starts_on
  )
  select jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'counts', jsonb_build_object('answers', (select count(*) from rows_ where outcome <> 'UNANSWERED'), 'active_days', (select count(distinct day) from rows_)),
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
      'period', case when x.academic_year is null then null else jsonb_build_object('academic_year', x.academic_year, 'term', x.term) end,
      'streams', x.streams
    ) order by x.starts_on desc nulls last, x.period_id nulls last) from per x), '[]'::jsonb)
  ) into result;
  return result;
end $fn$;

revoke all on function quizbox_league.require_passport_activity_on() from public, anon, authenticated;
revoke all on function public.league_passport_activity(uuid) from public, anon, authenticated;
grant execute on function public.league_passport_activity(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
