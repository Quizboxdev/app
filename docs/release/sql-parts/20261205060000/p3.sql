-- ---------------------------------------------------------------------------------------------------------------------------------- the calls
-- One level of the drill-down for a learner and a period under any version (a draft included). p_node null: the required subjects. p_limit caps the listed answers of a node.
create or replace function public.league_curriculum_drilldown(p_version uuid, p_learner uuid, p_period uuid, p_node uuid default null, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_drilldown_admin();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'learner_user_id', p_learner)
         || quizbox_league.curriculum_drill_json(v.parameters, pol.market_id, p_period, p_learner, p_node, p_limit);
end $fn$;

-- The shape of the curriculum below the required subjects of a version, and how much of it the bank and the evidence reach (one period when given). Counts only.
create or replace function public.league_curriculum_shape(p_version uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_drilldown_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period) || quizbox_league.curriculum_shape_json(v.parameters, pol.market_id, p_period);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_drilldown_admin(), quizbox_league.curriculum_tree(jsonb), quizbox_league.curriculum_rows(jsonb, uuid, uuid, uuid), quizbox_league.curriculum_stats_json(bigint, bigint, numeric, numeric, bigint, numeric, numeric, integer),
  quizbox_league.curriculum_drill_json(jsonb, uuid, uuid, uuid, uuid, integer), quizbox_league.curriculum_shape_json(jsonb, uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_curriculum_drilldown(uuid, uuid, uuid, uuid, integer), public.league_curriculum_shape(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_curriculum_drilldown(uuid, uuid, uuid, uuid, integer), public.league_curriculum_shape(uuid, uuid) to authenticated;


notify pgrst, 'reload schema';
