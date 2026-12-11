create or replace function public.league_subject_badge_options() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_subject_badges_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('version_id', x.version_id, 'period_id', x.period_id, 'level_code', x.level_code, 'subject_id', x.subject_id, 'subject', x.subject,
             'market', x.market, 'academic_year', x.academic_year, 'term', x.term, 'policy', x.policy, 'version_no', x.version_no)
           order by x.ends_on desc, x.market, x.level_code, x.subject)
      from (
        select distinct r.policy_version_id as version_id, r.period_id, e.level_code, r.subject_node_id as subject_id, coalesce(r.subject_title, 'Subject') as subject,
               m.name as market, a.academic_year, a.term, a.ends_on, p.name as policy, v.version_no
          from quizbox_league.subject_results r
          join quizbox_league.academic_periods a on a.id = r.period_id and a.ends_on <= current_date
          join quizbox_league.scoring_policy_versions v on v.id = r.policy_version_id and v.status = 'APPROVED'
          join quizbox_league.scoring_policies p on p.id = v.policy_id
          join public.markets m on m.id = a.market_id
          join quizbox_league.learner_enrolments e on e.learner_user_id = r.learner_user_id and e.market_id = a.market_id and e.verification = 'VERIFIED'
            and e.valid_from < a.ends_on and (e.valid_to is null or e.valid_to > a.starts_on)
         where r.status = 'OFFICIAL'
      ) x), '[]'::jsonb);
end $fn$;

create or replace function quizbox_league.subject_run(p_version uuid, p_period uuid, p_level_code text, p_subject uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; d quizbox_league.badge_definitions; v_ref text; v_cohort integer; v_rows jsonb; v_print text; v_title text;
begin
  per := quizbox_league.badge_run_period(p_version, p_period, 'QMI', p_level_code, 'NATIONAL_OVERALL');
  if p_subject is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where scope = 'NATIONAL_SUBJECT' and status = 'APPROVED' order by definition_key limit 1;
  if d.id is null then raise exception 'LG_BADGE_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  select left(coalesce(nullif(btrim(r.subject_title), ''), 'Subject'), 80) into v_title from quizbox_league.subject_results r
   where r.policy_version_id = p_version and r.period_id = p_period and r.subject_node_id = p_subject limit 1;
  v_ref := concat_ws(':', 'subject-run', p_period, p_version, btrim(p_level_code), p_subject);
  select count(*)::integer into v_cohort from quizbox_league.subject_pool(p_version, p_period, btrim(p_level_code), p_subject);
  with ranked as (
    select s.*, rank() over w::integer as rank, count(*) over (partition by s.value, s.total_seconds, s.completed_at) > 1 as shared
      from quizbox_league.subject_pool(p_version, p_period, btrim(p_level_code), p_subject) s
    window w as (order by s.value desc, s.total_seconds asc nulls last, s.completed_at asc nulls last)
  )
  select coalesce(jsonb_agg(jsonb_build_object('learner_user_id', r.learner_user_id, 'name', p.full_name, 'rank', r.rank, 'shared', r.shared,
           'credential_id', a.credential_id, 'award_status', a.verification_status) order by r.rank, p.full_name, r.learner_user_id), '[]'::jsonb),
         md5(coalesce(string_agg(r.learner_user_id::text || ':' || r.rank, ',' order by r.learner_user_id), '') || '|' || v_cohort)
    into v_rows, v_print
    from ranked r join public.profiles p on p.id = r.learner_user_id
    left join quizbox_league.badge_awards a on a.recipient_user_id = r.learner_user_id and a.definition_id = d.id and a.ranking_snapshot_ref = v_ref
   where r.rank <= d.maximum_rank and v_cohort >= d.minimum_cohort;
  return jsonb_build_object('market_id', per.market_id, 'ref', v_ref, 'subject', coalesce(v_title, 'Subject'), 'definition_key', d.definition_key, 'badge', d.label, 'material', d.material,
    'cohort', v_cohort, 'minimum_cohort', d.minimum_cohort, 'maximum_rank', d.maximum_rank, 'fingerprint', v_print, 'rows', v_rows);
end $fn$;

create or replace function public.league_subject_badge_preview(p_version uuid, p_period uuid, p_level_code text, p_subject uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare run jsonb;
begin
  perform quizbox_league.require_subject_badges_admin();
  run := quizbox_league.subject_run(p_version, p_period, p_level_code, p_subject);
  return (run - 'market_id' - 'ref' - 'rows') || jsonb_build_object('rows', coalesce(
    (select jsonb_agg(x.row - 'learner_user_id' order by x.n) from jsonb_array_elements(run -> 'rows') with ordinality as x(row, n)), '[]'::jsonb));
end $fn$;

create or replace function public.league_subject_badge_issue(p_version uuid, p_period uuid, p_level_code text, p_subject uuid, p_fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare run jsonb; r jsonb; got jsonb; v_issued integer := 0; v_already integer := 0; v_held integer := 0;
begin
  perform quizbox_league.require_subject_badges_admin();
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'subject_run', p_period, p_version, p_level_code, p_subject), 0));
  run := quizbox_league.subject_run(p_version, p_period, p_level_code, p_subject);
  if (run ->> 'cohort')::integer < (run ->> 'minimum_cohort')::integer then raise exception 'LG_BADGE_COHORT_TOO_SMALL' using errcode = '55000'; end if;
  if p_fingerprint is distinct from run ->> 'fingerprint' then raise exception 'LG_BADGE_RUN_CHANGED' using errcode = '55000'; end if;
  for r in select x from jsonb_array_elements(run -> 'rows') x loop
    if r ->> 'credential_id' is not null then v_already := v_already + 1; continue; end if;
    begin
      got := public.league_badge_issue((r ->> 'learner_user_id')::uuid, run ->> 'definition_key', (r ->> 'rank')::integer, (run ->> 'cohort')::integer, 'FINALIZED', run ->> 'ref',
        (run ->> 'market_id')::uuid, btrim(p_level_code), run ->> 'subject', p_period, p_version, null, null, null, run ->> 'subject');
      if (got ->> 'idempotent')::boolean then v_already := v_already + 1; else v_issued := v_issued + 1; end if;
    exception when object_not_in_prerequisite_state then
      if sqlerrm <> 'LG_HELD' then raise; end if;
      v_held := v_held + 1;
    end;
  end loop;
  perform quizbox_core.audit('league.subject_badges_issued', 'league_academic_period', p_period,
    jsonb_build_object('ref', run ->> 'ref', 'cohort', run -> 'cohort', 'issued', v_issued, 'already', v_already, 'held', v_held));
  return jsonb_build_object('issued', v_issued, 'already', v_already, 'held', v_held);
end $fn$;

revoke all on function quizbox_league.subject_results_store(uuid, uuid, uuid), quizbox_league.require_subject_badges_admin(), quizbox_league.subject_pool(uuid, uuid, text, uuid), quizbox_league.subject_run(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_subject_badge_options(), public.league_subject_badge_preview(uuid, uuid, text, uuid), public.league_subject_badge_issue(uuid, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_subject_badge_options(), public.league_subject_badge_preview(uuid, uuid, text, uuid), public.league_subject_badge_issue(uuid, uuid, text, uuid, text) to authenticated;


notify pgrst, 'reload schema';
