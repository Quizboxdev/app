-- QGI of a learner between two periods, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, an unknown period, or no policy gets null.
create or replace function public.league_growth_for(p_learner uuid, p_baseline_period uuid, p_current_period uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare pb quizbox_league.academic_periods; pc quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_indices_on();
  if p_learner is null or p_baseline_period is null or p_current_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into pb from quizbox_league.academic_periods where id = p_baseline_period;
  if not found then return null; end if;
  select * into pc from quizbox_league.academic_periods where id = p_current_period;
  if not found then return null; end if;
  if pb.market_id <> pc.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  v := quizbox_league.policy_active_version(pc.market_id, p_code, d);
  if v.id is null then return null; end if;
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'learner_user_id', p_learner)
         || quizbox_league.index_growth_doc(v.parameters, pc.market_id, p_baseline_period, p_current_period, p_learner);
end $fn$;

-- Administrators: the same for any version, a draft included.
create or replace function public.league_growth_preview(p_version uuid, p_learner uuid, p_baseline_period uuid, p_current_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; pb quizbox_league.academic_periods; pc quizbox_league.academic_periods;
begin
  perform quizbox_league.require_indices_admin();
  if p_learner is null or p_baseline_period is null or p_current_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into pb from quizbox_league.academic_periods where id = p_baseline_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pc from quizbox_league.academic_periods where id = p_current_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if pb.market_id <> pol.market_id or pc.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'version_status', v.status, 'learner_user_id', p_learner)
         || quizbox_league.index_growth_doc(v.parameters, pol.market_id, p_baseline_period, p_current_period, p_learner);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_indices_on(), quizbox_league.require_indices_admin(), quizbox_league.evidence_list_problems(jsonb, text, text), quizbox_league.index_params(jsonb, text),
  quizbox_league.index_doc(jsonb, uuid, uuid, uuid, text), quizbox_league.index_fingerprint(jsonb, uuid, uuid, uuid, text), quizbox_league.index_growth_doc(jsonb, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_indices_for(uuid, uuid, text, date), public.league_indices_preview(uuid, uuid, uuid), public.league_growth_for(uuid, uuid, uuid, text, date), public.league_growth_preview(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_indices_for(uuid, uuid, text, date), public.league_indices_preview(uuid, uuid, uuid), public.league_growth_for(uuid, uuid, uuid, text, date), public.league_growth_preview(uuid, uuid, uuid, uuid) to authenticated;


notify pgrst, 'reload schema';
