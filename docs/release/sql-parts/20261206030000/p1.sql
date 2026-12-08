-- QuizBox Academic League, Phase 05 bundled administrator package: institutional aggregation.
-- This is an administrator-only, counts-first reader. It does not publish a board,
-- recompute results, write data, or change the existing ranking contract.
begin;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_institutional_aggregation', 'false', 'Academic League: administrator school, region and class aggregation (needs stored eligible ranking results)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_institutional_aggregation' and scope_type = 'global');

create or replace function public.league_results_institutional_preview(
  p_version uuid,
  p_period uuid,
  p_index text,
  p_level_code text,
  p_scope text default 'SCHOOL',
  p_region uuid default null,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies;
        scope text := upper(coalesce(nullif(btrim(p_scope), ''), 'SCHOOL')); n integer := greatest(1, least(coalesce(p_limit, 50), 100)); r jsonb;
begin
  if not coalesce(quizbox_core.flag('flags.league_institutional_aggregation'), false)
     or not coalesce(quizbox_core.flag('flags.league_eligible_ranking_preview'), false)
     or not coalesce(quizbox_core.flag('flags.league_ranking_contract'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
  perform quizbox_league.require_results_admin();
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  if scope not in ('REGION', 'SCHOOL', 'CLASS') then raise exception 'LG_SCOPE_UNKNOWN' using errcode = '22023'; end if;
  if p_level_code is null or btrim(p_level_code) = '' then raise exception 'LG_LEVEL_REQUIRED' using errcode = '22023'; end if;
  if p_limit is not null and (p_limit < 1 or p_limit > 100) then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if per.id is null then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version and status = 'APPROVED';
  if v.id is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = '22023'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if pol.id is null then raise exception 'LG_POLICY_NOT_FOUND' using errcode = '22023'; end if;
  if pol.market_id <> per.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;

  with eligible as (
    select distinct on (e.learner_user_id)
           e.learner_user_id, e.institution_id, e.class_id, g.region_id
      from quizbox_league.learner_enrolments e
      left join quizbox_league.institution_geo g on g.institution_id = e.institution_id and g.market_id = e.market_id
     where e.market_id = per.market_id and e.level_code = p_level_code and e.verification = 'VERIFIED'
       and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
       and (p_region is null or g.region_id = p_region)
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ), latest as (
    select r.*, row_number() over (partition by r.learner_user_id order by r.revision_no desc) as rn
      from quizbox_league.index_results r
     where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = p_index
       and r.status = 'OFFICIAL' and r.value is not null
  ), people as (
    select e.*, l.value, l.total_seconds, l.completed_at
      from eligible e left join latest l on l.learner_user_id = e.learner_user_id and l.rn = 1
  ), groups as (
    select case when scope = 'REGION' then p.region_id when scope = 'SCHOOL' then p.institution_id else p.class_id end as group_id,
           case when scope = 'REGION' then rg.name when scope = 'SCHOOL' then i.name else c.class_name end as group_name,
           count(*)::integer as eligible_count,
           count(p.value)::integer as participant_count,
           avg(p.value) filter (where p.value is not null) as average_value,
           count(distinct p.institution_id)::integer as school_count
      from people p
      left join quizbox_league.regions rg on rg.id = p.region_id
      left join public.institutions i on i.id = p.institution_id
      left join public.classes c on c.id = p.class_id
     where (scope <> 'REGION' or p.region_id is not null)
       and (scope <> 'SCHOOL' or p.institution_id is not null)
       and (scope <> 'CLASS' or p.class_id is not null)
     group by 1, 2
  ), shaped as (
    select g.*, round((100.0 * g.participant_count / nullif(g.eligible_count, 0))::numeric, 2) as participation_pct,
           case when g.participant_count >= 10 and 100.0 * g.participant_count / nullif(g.eligible_count, 0) >= 50 then 'QUALIFIED' else 'PROVISIONAL' end as qualification_status
      from groups g
  ), ranked as (
    select s.*, rank() over (order by s.average_value desc nulls last, s.participation_pct desc nulls last, s.group_name asc, s.group_id) as rank
      from shaped s
  )
  select jsonb_build_object(
    'market_id', per.market_id, 'period_id', per.id, 'policy_version_id', p_version, 'index', p_index,
    'level_code', p_level_code, 'scope', scope, 'region_id', p_region,
    'minimum_cohort', 10, 'minimum_participation_pct', 50,
    'eligible_count', (select count(*) from eligible), 'groups_available', (select count(*) from ranked),
    'rows_returned', (select count(*) from (select 1 from ranked limit n) limited),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'rank', z.rank, 'group_id', z.group_id, 'group_name', z.group_name, 'eligible_count', z.eligible_count,
      'participant_count', z.participant_count, 'participation_pct', z.participation_pct,
      'average_value', round(z.average_value::numeric, 2), 'qualification_status', z.qualification_status,
      'school_count', z.school_count
    ) order by z.rank, z.group_id) from (select * from ranked order by rank, group_id limit n) z), '[]'::jsonb)
  ) into r;
  return r;
end $fn$;

revoke all on function public.league_results_institutional_preview(uuid, uuid, text, text, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.league_results_institutional_preview(uuid, uuid, text, text, text, uuid, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
