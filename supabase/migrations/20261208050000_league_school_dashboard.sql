-- Academic League Phase 09B: verified school-staff aggregate insights.
-- No learner ids, raw answers or ranking rows leave the database. The cohort is
-- restricted to verified enrolments belonging to the requested school and term.
-- Rollback: supabase/rollback/league_school_dashboard.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_school_dashboard_v1', 'false'::jsonb,
       'Academic League: verified school-staff aggregate insights (needs the learner dashboard, hierarchy, ledger, descriptive and time flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_school_dashboard_v1' and scope_type = 'global');

create or replace function quizbox_league.require_school_dashboard_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_school_dashboard_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_dashboard_insights_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_evidence_ledger'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_descriptive'), false)
     or not coalesce(quizbox_core.flag('flags.league_time_to_finish'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

create or replace function public.league_school_dashboard_periods(p_institution uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_school_dashboard_on();
  if p_institution is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not exists (select 1 from public.institutions where id = p_institution) then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'market_id', p.market_id, 'academic_year', p.academic_year,
      'term', p.term, 'starts_on', p.starts_on, 'ends_on', p.ends_on
    ) order by p.starts_on desc)
    from quizbox_league.academic_periods p
    where exists (
      select 1 from quizbox_league.learner_enrolments e
      where e.institution_id = p_institution and e.market_id = p.market_id
        and e.verification = 'VERIFIED'
        and e.valid_from < p.ends_on and coalesce(e.valid_to, 'infinity'::date) > p.starts_on
    )
  ), '[]'::jsonb);
end $fn$;

-- Counts and averages only. Every metric is cohort-scoped and based on the
-- evidence ledger snapshot for the period; excluded evidence is omitted.
create or replace function public.league_school_dashboard_for(
  p_institution uuid,
  p_period uuid,
  p_class uuid default null,
  p_level_code text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare
  per quizbox_league.academic_periods;
  school_name text;
  result jsonb;
begin
  perform quizbox_league.require_school_dashboard_on();
  if p_institution is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select i.name into school_name from public.institutions i where i.id = p_institution;
  if school_name is null then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;

  with cohort as (
    select distinct on (e.learner_user_id)
      e.learner_user_id, e.class_id, e.level_code
    from quizbox_league.learner_enrolments e
    where e.institution_id = p_institution and e.market_id = per.market_id
      and e.verification = 'VERIFIED'
      and e.valid_from < per.ends_on and coalesce(e.valid_to, 'infinity'::date) > per.starts_on
      and (p_class is null or e.class_id = p_class)
      and (p_level_code is null or e.level_code = p_level_code)
    order by e.learner_user_id, e.valid_from desc, e.id desc
  ), evidence as (
    select l.*, c.class_id, c.level_code
    from cohort c join quizbox_league.evidence_ledger l on l.learner_user_id = c.learner_user_id
    left join lateral (
      select s.integrity_status from quizbox_league.evidence_status_events s
      where s.ledger_id = l.id order by s.seq desc limit 1
    ) status on true
    where l.period_id = per.id
      and l.institution_id = p_institution
      and coalesce(status.integrity_status, 'UNREVIEWED') <> 'EXCLUDED'
  ), overall as (
    select
      (select count(*) from cohort)::integer as learner_count,
      count(distinct learner_user_id)::integer as learners_with_evidence,
      count(*) filter (where outcome <> 'UNANSWERED')::integer as answered,
      count(*) filter (where outcome = 'CORRECT')::integer as correct,
      count(*) filter (where outcome = 'INCORRECT')::integer as incorrect,
      count(*) filter (where outcome = 'UNANSWERED')::integer as unanswered,
      coalesce(sum(marks_awarded) filter (where outcome <> 'UNANSWERED'), 0) as marks_awarded,
      coalesce(sum(marks_available) filter (where outcome <> 'UNANSWERED'), 0) as marks_available,
      count(distinct (occurred_at at time zone 'UTC')::date) filter (where outcome <> 'UNANSWERED')::integer as active_days
    from evidence
  ), by_class as (
    select e.class_id, coalesce(c.class_name, 'Unassigned class') as class_name,
      count(distinct e.learner_user_id)::integer as learners_with_evidence,
      count(*) filter (where e.outcome <> 'UNANSWERED')::integer as answered,
      round((100.0 * sum(e.marks_awarded) filter (where e.outcome <> 'UNANSWERED') / nullif(sum(e.marks_available) filter (where e.outcome <> 'UNANSWERED'), 0))::numeric, 2) as accuracy_pct
    from evidence e left join public.classes c on c.id = e.class_id
    group by e.class_id, c.class_name
  ), by_level as (
    select e.level_code,
      count(distinct e.learner_user_id)::integer as learners_with_evidence,
      count(*) filter (where e.outcome <> 'UNANSWERED')::integer as answered,
      round((100.0 * sum(e.marks_awarded) filter (where e.outcome <> 'UNANSWERED') / nullif(sum(e.marks_available) filter (where e.outcome <> 'UNANSWERED'), 0))::numeric, 2) as accuracy_pct
    from evidence e group by e.level_code
  )
  select jsonb_build_object(
    'authorized', true,
    'school', jsonb_build_object('id', p_institution, 'name', school_name),
    'period', jsonb_build_object('id', per.id, 'market_id', per.market_id, 'academic_year', per.academic_year, 'term', per.term, 'starts_on', per.starts_on, 'ends_on', per.ends_on),
    'filters', jsonb_build_object('class_id', p_class, 'level_code', p_level_code),
    'overall', jsonb_build_object(
      'learner_count', o.learner_count, 'learners_with_evidence', o.learners_with_evidence,
      'answered', o.answered, 'correct', o.correct, 'incorrect', o.incorrect, 'unanswered', o.unanswered,
      'accuracy_pct', round((100.0 * o.marks_awarded / nullif(o.marks_available, 0))::numeric, 2), 'active_days', o.active_days
    ),
    'by_class', coalesce((select jsonb_agg(jsonb_build_object('class_id', b.class_id, 'class_name', b.class_name, 'learners_with_evidence', b.learners_with_evidence, 'answered', b.answered, 'accuracy_pct', b.accuracy_pct) order by b.class_name, b.class_id) from by_class b), '[]'::jsonb),
    'by_level', coalesce((select jsonb_agg(jsonb_build_object('level_code', b.level_code, 'learners_with_evidence', b.learners_with_evidence, 'answered', b.answered, 'accuracy_pct', b.accuracy_pct) order by b.level_code) from by_level b), '[]'::jsonb),
    'disclosure', jsonb_build_object('raw_answers_exposed', false, 'excluded_rows_omitted', true, 'minimum_cohort_rule', 'verified enrolments only')
  ) into result from overall o;
  return result;
end $fn$;

revoke all on function quizbox_league.require_school_dashboard_on() from public, anon, authenticated;
revoke all on function public.league_school_dashboard_periods(uuid) from public, anon, authenticated;
revoke all on function public.league_school_dashboard_for(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.league_school_dashboard_periods(uuid), public.league_school_dashboard_for(uuid, uuid, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
