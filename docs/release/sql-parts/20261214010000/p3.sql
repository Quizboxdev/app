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


notify pgrst, 'reload schema';
