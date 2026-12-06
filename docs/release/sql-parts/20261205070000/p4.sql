-- One level of the curriculum for a learner and a period, with the state of each node and the coverage of its indicators, under the thresholds that apply on p_on (today by default) in the version's market.
create or replace function public.league_curriculum_sufficiency(p_version uuid, p_learner uuid, p_period uuid, p_node uuid default null, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; th jsonb;
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  th := quizbox_league.curriculum_thresholds_for(pol.market_id, coalesce(p_on, (now() at time zone 'UTC')::date));
  return jsonb_build_object('version_id', v.id, 'period_id', p_period, 'learner_user_id', p_learner, 'thresholds', th)
         || quizbox_league.curriculum_sufficiency_json(v.parameters, pol.market_id, p_period, p_learner, p_node, th);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.curriculum_thresholds_guard(), quizbox_league.require_sufficiency_admin(), quizbox_league.curriculum_threshold_defaults(), quizbox_league.curriculum_threshold_problems(jsonb),
  quizbox_league.curriculum_thresholds_for(uuid, date), quizbox_league.curriculum_state(bigint, bigint, numeric, numeric, bigint, jsonb), quizbox_league.curriculum_evidence(jsonb, uuid, uuid, uuid),
  quizbox_league.curriculum_evidence_json(bigint, bigint, numeric, numeric, bigint, jsonb), quizbox_league.curriculum_sufficiency_json(jsonb, uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.league_curriculum_thresholds_set(uuid, jsonb, date, text), public.league_curriculum_thresholds_get(uuid, date), public.league_curriculum_sufficiency(uuid, uuid, uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.league_curriculum_thresholds_set(uuid, jsonb, date, text), public.league_curriculum_thresholds_get(uuid, date), public.league_curriculum_sufficiency(uuid, uuid, uuid, uuid, date) to authenticated;


notify pgrst, 'reload schema';
