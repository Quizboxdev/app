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
