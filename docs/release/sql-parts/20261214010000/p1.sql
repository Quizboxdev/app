-- QuizBox Academic League, Phase 07: issue badges from stored results, for the administrator issuing screen.
--
-- league_badge_issue takes the rank and the size of the group from its caller. A screen must not be trusted with either, so these
-- three functions work both out inside the database from the latest OFFICIAL stored results, and issue through league_badge_issue.
--   * league_badge_run_options  the finished terms that have stored results to issue from
--   * league_badge_run_groups   the classes, schools or regions in one of them
--   * league_badge_run_preview  who would receive a badge, and the fingerprint of that list
--   * league_badge_run_issue    issues to that list, only if it is still the same list
-- Order and ties are the stored ranking keys (OD-27): score, then total counted time, then completion date; equal on all three shares a rank.
-- National subject badges are not offered: a stored result holds no subject score.
-- Ships OFF behind flags.league_badge_issuing_v1, which also needs the badge registry's switches. Nothing existing is changed.


do $chk$
begin
  if to_regprocedure('public.league_badge_issue(uuid,text,integer,integer,text,text,uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261208020000_league_badge_registry.sql first';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.league_badge_qualify_preview(text,integer,integer,text,text)') and position('v_scope' in p.prosrc) > 0) then
    raise exception 'LG_SOURCE_SHAPE: apply 20261213010000_league_badge_qualify_fix.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_badge_issuing_v1', 'false', 'Academic League: administrators issue badges from stored results (needs the badge registry switches)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_badge_issuing_v1' and scope_type = 'global');

create or replace function quizbox_league.require_badge_issuing_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_badge_issuing_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  perform quizbox_league.require_badges_admin();
end $fn$;

-- Every verified learner of the level with an official result in the term, in their latest enrolment of that term.
create or replace function quizbox_league.badge_run_pool(p_version uuid, p_period uuid, p_index text, p_level_code text)
returns table(learner_user_id uuid, institution_id uuid, class_id uuid, region_id uuid, value numeric, total_seconds integer, completed_at timestamptz)
language sql stable security definer set search_path = '' as $fn$
  with per as (select * from quizbox_league.academic_periods a where a.id = p_period),
  enrolled as (
    select distinct on (e.learner_user_id) e.learner_user_id, e.institution_id, e.class_id
      from per join quizbox_league.learner_enrolments e on e.market_id = per.market_id and e.level_code = p_level_code and e.verification = 'VERIFIED'
        and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where coalesce(lc.status::text, 'not_required') <> 'withdrawn'
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ),
  latest as (
    select distinct on (r.learner_user_id) r.learner_user_id, r.status, r.value, r.total_seconds, r.completed_at
      from quizbox_league.index_results r
     where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = p_index
     order by r.learner_user_id, r.revision_no desc
  )
  select e.learner_user_id, e.institution_id, e.class_id, g.region_id, l.value, l.total_seconds, l.completed_at
    from enrolled e
    join latest l on l.learner_user_id = e.learner_user_id and l.status = 'OFFICIAL' and l.value is not null
    left join quizbox_league.institution_geo g on g.institution_id = e.institution_id
$fn$;

-- The finished term and approved policy a run is for, or a refusal.
create or replace function quizbox_league.badge_run_period(p_version uuid, p_period uuid, p_index text, p_level_code text, p_scope text)
returns quizbox_league.academic_periods language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v_market uuid;
begin
  if p_version is null or p_period is null or nullif(btrim(p_level_code), '') is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  if p_scope is null or p_scope <> all (array['CLASS', 'SCHOOL', 'REGION', 'NATIONAL_OVERALL']) then raise exception 'LG_BADGE_SCOPE_UNKNOWN' using errcode = '22023'; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if per.id is null then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.ends_on > current_date then raise exception 'LG_BADGE_PERIOD_OPEN' using errcode = '55000'; end if;
  select p.market_id into v_market from quizbox_league.scoring_policy_versions v join quizbox_league.scoring_policies p on p.id = v.policy_id where v.id = p_version and v.status = 'APPROVED';
  if v_market is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_market <> per.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  return per;
end $fn$;

create or replace function public.league_badge_run_options() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_badge_issuing_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('version_id', x.version_id, 'period_id', x.period_id, 'index', x.index_code, 'level_code', x.level_code, 'market', x.market,
             'academic_year', x.academic_year, 'term', x.term, 'policy', x.policy, 'version_no', x.version_no)
           order by x.ends_on desc, x.market, x.level_code, x.index_code)
      from (
        select distinct r.policy_version_id as version_id, r.period_id, r.index_code, e.level_code, m.name as market, a.academic_year, a.term, a.ends_on, p.name as policy, v.version_no
          from quizbox_league.index_results r
          join quizbox_league.academic_periods a on a.id = r.period_id and a.ends_on <= current_date
          join quizbox_league.scoring_policy_versions v on v.id = r.policy_version_id and v.status = 'APPROVED'
          join quizbox_league.scoring_policies p on p.id = v.policy_id and p.market_id = a.market_id
          join public.markets m on m.id = a.market_id
          join quizbox_league.learner_enrolments e on e.learner_user_id = r.learner_user_id and e.market_id = a.market_id and e.verification = 'VERIFIED'
            and e.valid_from < a.ends_on and (e.valid_to is null or e.valid_to > a.starts_on)
         where r.status = 'OFFICIAL' and r.index_code <> 'QGI'
      ) x), '[]'::jsonb);
end $fn$;
