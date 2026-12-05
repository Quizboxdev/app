-- The answer given to a person or an administrator: the parameters checked, then the summary over EVERY row in scope and the rows themselves (oldest first, at most p_limit).
create or replace function quizbox_league.eligibility_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_limit integer) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs, 'summary', null, 'rows', '[]'::jsonb); end if;
  return (
    with r as (select * from quizbox_league.eligibility_rows(merged, p_market, p_period, p_learner))
    select jsonb_build_object('problems', '[]'::jsonb,
      'summary', jsonb_build_object('rows', (select count(*) from r), 'counted', (select count(*) from r where counted),
         'by_reason', coalesce((select jsonb_object_agg(k, n) from (select coalesce(r2.reason, 'COUNTED') as k, count(*) as n from r r2 group by 1) s), '{}'::jsonb)),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('ledger_id', x.ledger_id, 'source', x.source, 'evidence_quality', x.evidence_quality, 'independence', x.independence, 'outcome', x.outcome,
           'occurred_at', x.occurred_at, 'question_id', x.question_id, 'family_key', x.family_key, 'level_code', x.level_code, 'marks_awarded', x.marks_awarded, 'marks_available', x.marks_available,
           'counted', x.counted, 'reason', x.reason) order by x.occurred_at, x.ledger_id)
         from (select * from r order by r.occurred_at, r.ledger_id limit p_limit) x), '[]'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- What counts for a learner in a period, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, or no policy in force, gets null.
create or replace function public.league_eligibility_for(p_learner uuid, p_period uuid, p_code text, p_on date default null, p_limit integer default 200) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_eligibility_on();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if p_learner is null or p_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then return null; end if;
  v := quizbox_league.policy_active_version(per.market_id, p_code, d);
  if v.id is null then return null; end if;
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'learner_user_id', p_learner, 'period_id', p_period)
         || quizbox_league.eligibility_json(v.parameters, per.market_id, p_period, p_learner, p_limit);
end $fn$;

-- Administrators: the same for any version, a draft included, for one learner, so a change is seen on real evidence before it is approved. Writes nothing.
create or replace function public.league_eligibility_preview(p_version uuid, p_learner uuid, p_period uuid default null, p_limit integer default 200) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_eligibility_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'learner_user_id', p_learner, 'period_id', p_period)
         || quizbox_league.eligibility_json(v.parameters, pol.market_id, p_period, p_learner, p_limit);
end $fn$;

-- Administrators: counts only, for every learner of the policy's market (and one period when given). What a policy would count, and why the rest does not, before anyone is ranked on it.
create or replace function public.league_eligibility_report(p_version uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; merged jsonb; probs jsonb;
begin
  perform quizbox_league.require_eligibility_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  merged := quizbox_league.policy_defaults() || v.parameters;
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('version_id', v.id, 'problems', probs); end if;
  return (
    with r as (select * from quizbox_league.eligibility_rows(merged, pol.market_id, p_period, null))
    select jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'problems', '[]'::jsonb,
      'rows', (select count(*) from r), 'counted', (select count(*) from r where counted),
      'learners', (select count(distinct learner_user_id) from r), 'learners_with_counted', (select count(distinct learner_user_id) from r where counted),
      'by_reason', coalesce((select jsonb_object_agg(k, n) from (select coalesce(r2.reason, 'COUNTED') as k, count(*) as n from r r2 group by 1) s), '{}'::jsonb),
      'by_source', coalesce((select jsonb_object_agg(s.source, jsonb_build_object('rows', s.n, 'counted', s.c)) from (select r3.source, count(*) as n, count(*) filter (where r3.counted) as c from r r3 group by 1) s), '{}'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_eligibility_on(), quizbox_league.require_eligibility_admin(), quizbox_league.policy_extension_keys(), quizbox_league.policy_extension_defaults(), quizbox_league.policy_extension_problems(jsonb),
  quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid), quizbox_league.eligibility_json(jsonb, uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.league_eligibility_for(uuid, uuid, text, date, integer), public.league_eligibility_preview(uuid, uuid, uuid, integer), public.league_eligibility_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_eligibility_for(uuid, uuid, text, date, integer), public.league_eligibility_preview(uuid, uuid, uuid, integer), public.league_eligibility_report(uuid, uuid) to authenticated;


notify pgrst, 'reload schema';
