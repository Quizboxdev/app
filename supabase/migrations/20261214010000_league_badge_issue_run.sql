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
begin;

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

create or replace function public.league_badge_run_groups(p_version uuid, p_period uuid, p_index text, p_level_code text, p_scope text)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_badge_issuing_admin();
  perform quizbox_league.badge_run_period(p_version, p_period, p_index, p_level_code, p_scope);
  if p_scope = 'NATIONAL_OVERALL' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'cohort', g.cohort) order by g.name, g.id)
      from (
        select x.id, x.cohort,
               case p_scope
                 when 'SCHOOL' then (select i.name from public.institutions i where i.id = x.id)
                 when 'REGION' then (select rg.name from quizbox_league.regions rg where rg.id = x.id)
                 else (select i.name || ' · ' || coalesce(to_jsonb(c) ->> 'name', c.grade_code, 'class') from public.classes c join public.institutions i on i.id = c.institution_id where c.id = x.id)
               end as name
          from (
            select case p_scope when 'CLASS' then s.class_id when 'SCHOOL' then s.institution_id else s.region_id end as id, count(*)::integer as cohort
              from quizbox_league.badge_run_pool(p_version, p_period, p_index, btrim(p_level_code)) s group by 1
          ) x where x.id is not null
      ) g), '[]'::jsonb);
end $fn$;

-- The run itself: the group in rank order, the badge it earns, and what has already happened to each learner.
create or replace function quizbox_league.badge_run(p_version uuid, p_period uuid, p_index text, p_level_code text, p_scope text, p_group uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; d quizbox_league.badge_definitions; v_ref text; v_cohort integer; v_rows jsonb; v_print text; v_stale integer; v_held boolean;
begin
  per := quizbox_league.badge_run_period(p_version, p_period, p_index, p_level_code, p_scope);
  if (p_scope = 'NATIONAL_OVERALL') <> (p_group is null) then raise exception 'LG_BADGE_GROUP_REQUIRED' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where scope = p_scope and status = 'APPROVED' order by definition_key limit 1;
  if d.id is null then raise exception 'LG_BADGE_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  v_ref := concat_ws(':', 'run', p_period, p_version, p_index, btrim(p_level_code), p_scope, coalesce(p_group::text, 'all'));
  v_held := to_regprocedure('quizbox_league.held(uuid,uuid,text)') is not null and coalesce(quizbox_core.flag('flags.league_integrity_v1'), false);

  select count(*)::integer into v_cohort from quizbox_league.badge_run_pool(p_version, p_period, p_index, btrim(p_level_code)) s
   where p_group is null or p_group = case p_scope when 'CLASS' then s.class_id when 'SCHOOL' then s.institution_id else s.region_id end;

  with ranked as (
    select s.*, rank() over w::integer as rank, count(*) over (partition by s.value, s.total_seconds, s.completed_at) > 1 as shared
      from quizbox_league.badge_run_pool(p_version, p_period, p_index, btrim(p_level_code)) s
     where p_group is null or p_group = case p_scope when 'CLASS' then s.class_id when 'SCHOOL' then s.institution_id else s.region_id end
    window w as (order by s.value desc, s.total_seconds asc nulls last, s.completed_at asc nulls last)
  )
  select coalesce(jsonb_agg(jsonb_build_object('learner_user_id', r.learner_user_id, 'name', p.full_name, 'rank', r.rank, 'shared', r.shared,
           'institution_id', r.institution_id, 'class_id', r.class_id, 'region_id', r.region_id,
           'credential_id', a.credential_id, 'award_status', a.verification_status, 'award_rank', a.exact_rank) order by r.rank, p.full_name, r.learner_user_id), '[]'::jsonb),
         md5(coalesce(string_agg(r.learner_user_id::text || ':' || r.rank, ',' order by r.learner_user_id), '') || '|' || v_cohort)
    into v_rows, v_print
    from ranked r
    join public.profiles p on p.id = r.learner_user_id
    left join quizbox_league.badge_awards a on a.recipient_user_id = r.learner_user_id and a.definition_id = d.id and a.ranking_snapshot_ref = v_ref
   where r.rank <= d.maximum_rank and v_cohort >= d.minimum_cohort;

  if v_held then
    -- Looked up by name at run time, so this file does not require the integrity migration.
    execute 'select coalesce(jsonb_agg(x.row || jsonb_build_object(''held'', quizbox_league.held((x.row ->> ''learner_user_id'')::uuid, $2, null)) order by x.n), ''[]''::jsonb) from jsonb_array_elements($1) with ordinality as x(row, n)'
      into v_rows using v_rows, p_period;
  end if;

  select count(*)::integer into v_stale from quizbox_league.badge_awards a
   where a.ranking_snapshot_ref = v_ref and a.verification_status = 'FINALIZED'
     and not exists (select 1 from jsonb_array_elements(v_rows) x where (x ->> 'learner_user_id')::uuid = a.recipient_user_id and (x ->> 'rank')::integer = a.exact_rank);

  return jsonb_build_object('market_id', per.market_id, 'ref', v_ref, 'definition_key', d.definition_key, 'badge', d.label, 'material', d.material,
    'cohort', v_cohort, 'minimum_cohort', d.minimum_cohort, 'maximum_rank', d.maximum_rank, 'fingerprint', v_print, 'awards_not_matching', v_stale, 'rows', v_rows);
end $fn$;

create or replace function public.league_badge_run_preview(p_version uuid, p_period uuid, p_index text, p_level_code text, p_scope text, p_group uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare run jsonb;
begin
  perform quizbox_league.require_badge_issuing_admin();
  run := quizbox_league.badge_run(p_version, p_period, p_index, p_level_code, p_scope, p_group);
  -- The learner and school identifiers stay in the database: the screen needs a name, a rank and what has happened.
  return (run - 'market_id' - 'ref' - 'rows') || jsonb_build_object('rows', coalesce(
    (select jsonb_agg(x.row - 'learner_user_id' - 'institution_id' - 'class_id' - 'region_id' order by x.n) from jsonb_array_elements(run -> 'rows') with ordinality as x(row, n)), '[]'::jsonb));
end $fn$;

create or replace function public.league_badge_run_issue(p_version uuid, p_period uuid, p_index text, p_level_code text, p_scope text, p_group uuid, p_fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare run jsonb; r jsonb; got jsonb; v_issued integer := 0; v_already integer := 0; v_held integer := 0;
begin
  perform quizbox_league.require_badge_issuing_admin();
  -- One issue of a given group at a time.
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'badge_run', p_period, p_version, p_index, p_level_code, p_scope, p_group), 0));
  run := quizbox_league.badge_run(p_version, p_period, p_index, p_level_code, p_scope, p_group);
  if (run ->> 'cohort')::integer < (run ->> 'minimum_cohort')::integer then raise exception 'LG_BADGE_COHORT_TOO_SMALL' using errcode = '55000'; end if;
  if p_fingerprint is distinct from run ->> 'fingerprint' then raise exception 'LG_BADGE_RUN_CHANGED' using errcode = '55000'; end if;

  for r in select x from jsonb_array_elements(run -> 'rows') x loop
    if r ->> 'credential_id' is not null then v_already := v_already + 1; continue; end if;
    begin
      got := public.league_badge_issue(
        (r ->> 'learner_user_id')::uuid, run ->> 'definition_key', (r ->> 'rank')::integer, (run ->> 'cohort')::integer, 'FINALIZED', run ->> 'ref',
        (run ->> 'market_id')::uuid, btrim(p_level_code),
        case p_index when 'QMI' then 'Mastery' when 'QPI' then 'Practice' when 'QCI' then 'Competition' else 'Curriculum coverage' end,
        p_period, p_version,
        case when p_scope <> 'NATIONAL_OVERALL' then (r ->> 'region_id')::uuid end,
        case when p_scope in ('CLASS', 'SCHOOL') then (r ->> 'institution_id')::uuid end,
        case when p_scope = 'CLASS' then (r ->> 'class_id')::uuid end);
      if (got ->> 'idempotent')::boolean then v_already := v_already + 1; else v_issued := v_issued + 1; end if;
    exception when object_not_in_prerequisite_state then
      -- A held learner keeps their place in the ranking and receives nothing until the hold is released.
      if sqlerrm <> 'LG_HELD' then raise; end if;
      v_held := v_held + 1;
    end;
  end loop;

  perform quizbox_core.audit('league.badge_run_issued', 'league_academic_period', p_period,
    jsonb_build_object('ref', run ->> 'ref', 'cohort', run -> 'cohort', 'issued', v_issued, 'already', v_already, 'held', v_held));
  return jsonb_build_object('issued', v_issued, 'already', v_already, 'held', v_held);
end $fn$;

revoke all on function quizbox_league.require_badge_issuing_admin(), quizbox_league.badge_run_pool(uuid, uuid, text, text), quizbox_league.badge_run_period(uuid, uuid, text, text, text),
  quizbox_league.badge_run(uuid, uuid, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.league_badge_run_options(), public.league_badge_run_groups(uuid, uuid, text, text, text),
  public.league_badge_run_preview(uuid, uuid, text, text, text, uuid), public.league_badge_run_issue(uuid, uuid, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.league_badge_run_options(), public.league_badge_run_groups(uuid, uuid, text, text, text),
  public.league_badge_run_preview(uuid, uuid, text, text, text, uuid), public.league_badge_run_issue(uuid, uuid, text, text, text, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
