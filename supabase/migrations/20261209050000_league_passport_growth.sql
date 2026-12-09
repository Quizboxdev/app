-- Academic League Phase 10, slice G: the academic passport's growth section (read only).
-- For each pair of CLOSED academic periods with a stored official growth result (QGI: the overall mastery of a later period minus that of an earlier baseline, in percentage points),
-- returns the two periods, the two overall mastery figures and the change. It reads quizbox_league.index_results, the append-only evidence of slice L; it computes and writes nothing.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress (quizbox_league.sees_all, as the cabinet and passport).
-- Not returned: the policy version, hash, fingerprint, who worked it out, revision reasons, per-subject or per-topic detail, other learners.
-- Not in this slice: curriculum coverage, interventions, historical rankings, sharing and verification.
-- Closed until the owner enables flags.league_passport_growth_v1 (which also needs the hierarchy and stored-results flags).
-- Rollback: supabase/rollback/league_passport_growth.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_passport_growth_v1', 'false'::jsonb,
       'Academic League: growth between finished terms in the learner''s academic passport, from stored official growth results (needs the hierarchy and stored-results flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_passport_growth_v1' and scope_type = 'global');

create or replace function quizbox_league.require_passport_growth_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_passport_growth_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- One entry per (current period, baseline period) pair, both CLOSED (end date before today). Of all stored QGI rows for the pair, under any policy version, the most recently worked out one is current.
-- Stored growth is only ever OFFICIAL (a provisional or refused growth is never stored), but the status is checked anyway. Newest current period first, then newest baseline.
create or replace function public.league_passport_growth(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare result jsonb;
begin
  perform quizbox_league.require_passport_growth_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'growth', '[]'::jsonb, 'counts', null);
  end if;
  with latest as (
    select distinct on (r.period_id, r.baseline_period_id) r.period_id, r.baseline_period_id, r.status, r.value, r.computed_at, r.document
    from quizbox_league.index_results r
    where r.learner_user_id = p_learner and r.index_code = 'QGI' and r.baseline_period_id is not null
    order by r.period_id, r.baseline_period_id, r.computed_at desc, r.revision_no desc, r.id
  ), shown as (
    select l.*, pc.academic_year as cur_year, pc.term as cur_term, pc.starts_on as cur_start, pb.academic_year as base_year, pb.term as base_term, pb.starts_on as base_start
    from latest l
    join quizbox_league.academic_periods pc on pc.id = l.period_id
    join quizbox_league.academic_periods pb on pb.id = l.baseline_period_id
    where l.status = 'OFFICIAL' and pc.ends_on < current_date and pb.ends_on < current_date
  )
  select jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'counts', jsonb_build_object('comparisons', (select count(*) from shown)),
    'growth', coalesce((select jsonb_agg(jsonb_build_object(
      'period', jsonb_build_object('academic_year', s.cur_year, 'term', s.cur_term),
      'baseline_period', jsonb_build_object('academic_year', s.base_year, 'term', s.base_term),
      'change', s.value,
      'baseline_value', s.document #> '{baseline,value}',
      'current_value', s.document #> '{current,value}',
      'computed_at', s.computed_at
    ) order by s.cur_start desc, s.base_start desc, s.period_id, s.baseline_period_id) from shown s), '[]'::jsonb)
  ) into result;
  return result;
end $fn$;

revoke all on function quizbox_league.require_passport_growth_on() from public, anon, authenticated;
revoke all on function public.league_passport_growth(uuid) from public, anon, authenticated;
grant execute on function public.league_passport_growth(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
