-- Academic League Phase 09: authorized learner/guardian insights.
-- The dashboard is an aggregate read contract only: no raw evidence, answers or
-- ranking rows are exposed to the browser. It is closed until the owner enables
-- flags.league_dashboard_insights_v1 and its existing League dependencies.
-- Rollback: supabase/rollback/league_dashboard_insights.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_dashboard_insights_v1', 'false'::jsonb,
       'Academic League: authorized learner and guardian insights (needs the hierarchy, evidence, descriptive, time, mastery and indices flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_dashboard_insights_v1' and scope_type = 'global');

create or replace function quizbox_league.require_dashboard_insights_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_dashboard_insights_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_evidence_ledger'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_descriptive'), false)
     or not coalesce(quizbox_core.flag('flags.league_time_to_finish'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_mastery'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_indices'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- Period discovery is learner-scoped. It never broadens the existing sees_all
-- rule (learner, administrator, or a consented guardian).
create or replace function public.league_dashboard_periods(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_dashboard_insights_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'market_id', p.market_id, 'academic_year', p.academic_year,
      'term', p.term, 'starts_on', p.starts_on, 'ends_on', p.ends_on
    ) order by p.starts_on desc)
    from quizbox_league.academic_periods p
    where exists (
      select 1 from quizbox_league.learner_enrolments e
      where e.learner_user_id = p_learner and e.market_id = p.market_id
        and e.valid_from < p.ends_on and coalesce(e.valid_to, 'infinity'::date) > p.starts_on
    )
  ), '[]'::jsonb);
end $fn$;

-- One authorized aggregate request for the parent/learner screen. The existing
-- readers keep their own policy and evidence checks; this wrapper only composes
-- them and passes the historical period end as the policy date.
create or replace function public.league_dashboard_for(
  p_learner uuid,
  p_period uuid,
  p_policy_code text default null,
  p_from date default null,
  p_to date default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare
  per quizbox_league.academic_periods;
  baseline uuid;
  code text;
  from_date date;
  to_date date;
  policy_on date;
begin
  perform quizbox_league.require_dashboard_insights_on();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'ready', false, 'data', null);
  end if;

  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  code := coalesce(nullif(btrim(p_policy_code), ''), (
    select pol.code
    from quizbox_league.scoring_policies pol
    join quizbox_league.scoring_policy_versions ver on ver.policy_id = pol.id
    where pol.market_id = per.market_id and ver.status = 'APPROVED'
      and ver.effective_from <= per.ends_on
      and (pol.retired_on is null or pol.retired_on > per.ends_on)
    order by ver.effective_from desc, ver.version_no desc
    limit 1
  ));
  if code is null then
    return jsonb_build_object(
      'authorized', true, 'ready', false, 'reason', 'NO_APPROVED_POLICY',
      'period', jsonb_build_object('id', per.id, 'market_id', per.market_id, 'academic_year', per.academic_year, 'term', per.term, 'starts_on', per.starts_on, 'ends_on', per.ends_on),
      'policy_code', null
    );
  end if;
  if not exists (
    select 1
    from quizbox_league.scoring_policies pol
    join quizbox_league.scoring_policy_versions ver on ver.policy_id = pol.id
    where pol.market_id = per.market_id and pol.code = code and ver.status = 'APPROVED'
      and ver.effective_from <= per.ends_on
      and (pol.retired_on is null or pol.retired_on > per.ends_on)
  ) then
    return jsonb_build_object(
      'authorized', true, 'ready', false, 'reason', 'NO_APPROVED_POLICY',
      'period', jsonb_build_object('id', per.id, 'market_id', per.market_id, 'academic_year', per.academic_year, 'term', per.term, 'starts_on', per.starts_on, 'ends_on', per.ends_on),
      'policy_code', null
    );
  end if;

  from_date := coalesce(p_from, per.starts_on);
  to_date := coalesce(p_to, per.ends_on);
  if from_date > to_date then raise exception 'LG_DATE_RANGE' using errcode = '22023'; end if;
  select prior.id into baseline
  from quizbox_league.academic_periods prior
  where prior.market_id = per.market_id and prior.ends_on <= per.starts_on
  order by prior.ends_on desc
  limit 1;
  policy_on := per.ends_on;

  return jsonb_build_object(
    'authorized', true, 'ready', true, 'learner_user_id', p_learner,
    'period', jsonb_build_object('id', per.id, 'market_id', per.market_id, 'academic_year', per.academic_year, 'term', per.term, 'starts_on', per.starts_on, 'ends_on', per.ends_on),
    'policy_code', code, 'baseline_period_id', baseline,
    'metrics', public.league_metrics_for(p_learner, from_date, to_date),
    'time', public.league_time_for(p_learner, from_date, to_date),
    'mastery', public.league_mastery_for(p_learner, p_period, code, policy_on),
    'indices', public.league_indices_for(p_learner, p_period, code, policy_on),
    'growth', case when baseline is null then null else public.league_growth_for(p_learner, baseline, p_period, code, policy_on) end
  );
end $fn$;

revoke all on function quizbox_league.require_dashboard_insights_on() from public, anon, authenticated;
revoke all on function public.league_dashboard_periods(uuid) from public, anon, authenticated;
revoke all on function public.league_dashboard_for(uuid, uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.league_dashboard_periods(uuid), public.league_dashboard_for(uuid, uuid, text, date, date) to authenticated;

commit;
notify pgrst, 'reload schema';
