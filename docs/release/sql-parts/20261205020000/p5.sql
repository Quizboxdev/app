-- Administrators: the blueprint of a version, and whether the bank can fill it.
create or replace function public.league_mastery_blueprint(p_version uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; merged jsonb; content jsonb := null;
begin
  perform quizbox_league.require_mastery_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters;
  if jsonb_array_length(quizbox_league.policy_shape_problems(merged)) = 0 then content := quizbox_league.policy_content_check(merged) -> 'problems'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'content_problems', content) || quizbox_league.mastery_blueprint_json(merged);
end $fn$;

-- Administrators: counts only, for every learner of the policy's market (and one period when given).
create or replace function public.league_mastery_report(p_version uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_mastery_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period) || quizbox_league.mastery_report_json(v.parameters, pol.market_id, p_period);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_mastery_on(), quizbox_league.require_mastery_admin(), quizbox_league.mastery_nodes(jsonb), quizbox_league.mastery_structure(jsonb),
  quizbox_league.mastery_sample(jsonb, uuid, uuid, uuid), quizbox_league.mastery_subject_rows(jsonb, uuid, uuid, uuid), quizbox_league.mastery_json(jsonb, uuid, uuid, uuid),
  quizbox_league.mastery_report_json(jsonb, uuid, uuid), quizbox_league.mastery_blueprint_json(jsonb) from public, anon, authenticated;
revoke all on function public.league_mastery_for(uuid, uuid, text, date), public.league_mastery_preview(uuid, uuid, uuid), public.league_mastery_blueprint(uuid), public.league_mastery_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_mastery_for(uuid, uuid, text, date), public.league_mastery_preview(uuid, uuid, uuid), public.league_mastery_blueprint(uuid), public.league_mastery_report(uuid, uuid) to authenticated;


notify pgrst, 'reload schema';
