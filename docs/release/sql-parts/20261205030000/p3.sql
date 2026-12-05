-- ---------------------------------------------------------------------------------------------------------------------------------- growth
-- QGI of one learner between two periods under one policy version. status: OFFICIAL (a figure), PROVISIONAL (a period has no official QMI yet) or REFUSED (a comparison that must not be made), always with the reason.
create or replace function quizbox_league.index_growth_doc(p_params jsonb, p_market uuid, p_baseline uuid, p_current uuid, p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb; pb quizbox_league.academic_periods; pc quizbox_league.academic_periods; b jsonb; c jsonb; bl text[]; cl text[]; dec integer; reason text;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('index', 'QGI', 'problems', probs); end if;
  dec := (merged ->> 'score_decimals')::integer;
  select * into pb from quizbox_league.academic_periods where id = p_baseline;
  select * into pc from quizbox_league.academic_periods where id = p_current;
  if p_baseline = p_current then reason := 'SAME_PERIOD';
  elsif pb.starts_on >= pc.starts_on then reason := 'BASELINE_NOT_FIRST';
  end if;
  if reason is not null then
    return jsonb_build_object('index', 'QGI', 'problems', '[]'::jsonb, 'status', 'REFUSED', 'reason', reason, 'value', null, 'unit', 'percentage points', 'baseline_period_id', p_baseline, 'current_period_id', p_current);
  end if;
  b := quizbox_league.index_doc(merged, p_market, p_baseline, p_learner, 'QMI');
  c := quizbox_league.index_doc(merged, p_market, p_current, p_learner, 'QMI');
  select array_agg(distinct e.level_code order by e.level_code) into bl from quizbox_league.eligibility_rows(merged, p_market, p_baseline, p_learner) e where e.counted;
  select array_agg(distinct e.level_code order by e.level_code) into cl from quizbox_league.eligibility_rows(merged, p_market, p_current, p_learner) e where e.counted;
  if bl is not null and cl is not null and (array_length(bl, 1) <> 1 or array_length(cl, 1) <> 1 or bl <> cl) then reason := 'LEVEL_NOT_COMPARABLE';
  elsif b ->> 'status' <> 'OFFICIAL' then reason := 'BASELINE_NOT_OFFICIAL';
  elsif c ->> 'status' <> 'OFFICIAL' then reason := 'CURRENT_NOT_OFFICIAL';
  end if;
  return jsonb_build_object('index', 'QGI', 'problems', '[]'::jsonb,
    'status', case when reason = 'LEVEL_NOT_COMPARABLE' then 'REFUSED' when reason is not null then 'PROVISIONAL' else 'OFFICIAL' end,
    'reason', reason, 'unit', 'percentage points',
    'value', case when reason is null then round((c ->> 'value')::numeric - (b ->> 'value')::numeric, dec) end,
    'baseline_period_id', p_baseline, 'current_period_id', p_current,
    'baseline', jsonb_build_object('status', b ->> 'status', 'value', b -> 'value', 'levels', coalesce(to_jsonb(bl), '[]'::jsonb), 'missing_subjects', b -> 'missing_subjects'),
    'current', jsonb_build_object('status', c ->> 'status', 'value', c -> 'value', 'levels', coalesce(to_jsonb(cl), '[]'::jsonb), 'missing_subjects', c -> 'missing_subjects'));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- The four indices of a learner in a period, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, or no policy in force, gets null.
create or replace function public.league_indices_for(p_learner uuid, p_period uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date); merged jsonb; probs jsonb;
begin
  perform quizbox_league.require_indices_on();
  if p_learner is null or p_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then return null; end if;
  v := quizbox_league.policy_active_version(per.market_id, p_code, d);
  if v.id is null then return null; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'period_id', p_period, 'learner_user_id', p_learner, 'problems', probs,
    'indices', case when jsonb_array_length(probs) > 0 then null else jsonb_build_object(
      'QMI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QMI'), 'QPI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QPI'),
      'QCI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QCI'), 'QCOI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QCOI')) end);
end $fn$;

-- Administrators: the same for any version, a draft included, for one learner. Also says what approval would still refuse (content_problems). Writes nothing.
create or replace function public.league_indices_preview(p_version uuid, p_learner uuid, p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; merged jsonb; probs jsonb; content jsonb := null;
begin
  perform quizbox_league.require_indices_admin();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) = 0 then content := quizbox_league.policy_content_check(merged) -> 'problems'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'learner_user_id', p_learner, 'problems', probs, 'content_problems', content,
    'indices', case when jsonb_array_length(probs) > 0 then null else jsonb_build_object(
      'QMI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QMI'), 'QPI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QPI'),
      'QCI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QCI'), 'QCOI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QCOI')) end);
end $fn$;
