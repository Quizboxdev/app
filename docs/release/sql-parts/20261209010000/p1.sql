-- Academic League Phase 10, slice A: the learner's trophy cabinet (read only).
-- A learner, a consented guardian or an administrator can read the learner's own badge history.
-- Nothing is written, and no public or shared view exists yet (sharing and verification are later slices).
-- Closed until the owner enables flags.league_trophy_cabinet_v1 (which also needs hierarchy and badge registry flags).
-- Rollback: supabase/rollback/league_trophy_cabinet.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_trophy_cabinet_v1', 'false'::jsonb,
       'Academic League: learner trophy cabinet, the learner''s own badge history (needs the hierarchy and badge registry flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_trophy_cabinet_v1' and scope_type = 'global');

create or replace function quizbox_league.require_trophy_cabinet_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_trophy_cabinet_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_badge_issuance'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- State of a trophy, stated once so the screen and the tests agree:
--   REVOKED / SUPERSEDED  the registry says so (the reason stays with administrators);
--   ACTIVE                finalized, and its award period has not ended (or it has no period);
--   ARCHIVED              finalized, and its award period has ended. It stays in the cabinet for good.
-- A learner's grade, school or enrolment never changes this list: it reads only the award rows.
create or replace function public.league_trophy_cabinet(p_learner uuid, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare result jsonb;
begin
  perform quizbox_league.require_trophy_cabinet_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'trophies', '[]'::jsonb, 'counts', null);
  end if;
  with t as (
    select a.id, a.credential_id, d.definition_key, d.label, d.scope, a.material, a.rank_band, a.exact_rank, a.rank_colours,
           a.championship_stars, a.achievement_category, a.level_code, a.subject_code, a.eligible_cohort, a.awarded_at,
           p.id as period_id, p.academic_year, p.term, p.ends_on,
           case when a.verification_status = 'REVOKED' then 'REVOKED'
                when a.verification_status = 'SUPERSEDED' then 'SUPERSEDED'
                when p.id is null or p.ends_on >= current_date then 'ACTIVE'
                else 'ARCHIVED' end as state
    from quizbox_league.badge_awards a
    join quizbox_league.badge_definitions d on d.id = a.definition_id
    left join quizbox_league.academic_periods p on p.id = a.award_period_id
    where a.recipient_user_id = p_learner
    order by a.awarded_at desc, a.id
    limit p_limit
  )
  select jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'counts', jsonb_build_object(
      'total', (select count(*) from t),
      'active', (select count(*) from t where state = 'ACTIVE'),
      'archived', (select count(*) from t where state = 'ARCHIVED'),
      'revoked', (select count(*) from t where state = 'REVOKED'),
      'superseded', (select count(*) from t where state = 'SUPERSEDED')),
    'trophies', coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'credential_id', t.credential_id, 'definition_key', t.definition_key, 'label', t.label, 'scope', t.scope,
      'material', t.material, 'rank_band', t.rank_band, 'rank', t.exact_rank, 'rank_colours', t.rank_colours,
      'championship_stars', t.championship_stars, 'achievement_category', t.achievement_category,
      'level_code', t.level_code, 'subject_code', t.subject_code, 'eligible_cohort', t.eligible_cohort,
      'awarded_at', t.awarded_at, 'state', t.state,
      'period', case when t.period_id is null then null else jsonb_build_object('id', t.period_id, 'academic_year', t.academic_year, 'term', t.term) end
    ) order by t.awarded_at desc, t.id) from t), '[]'::jsonb)
  ) into result;
  return result;
end $fn$;

revoke all on function quizbox_league.require_trophy_cabinet_on() from public, anon, authenticated;
revoke all on function public.league_trophy_cabinet(uuid, integer) from public, anon, authenticated;
grant execute on function public.league_trophy_cabinet(uuid, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
