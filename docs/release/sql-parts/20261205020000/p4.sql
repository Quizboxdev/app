-- Counts only, for every learner of the market (and one period when given): how many are OFFICIAL or PROVISIONAL in each subject and for QMI, and where the evidence went.
create or replace function quizbox_league.mastery_report_json(p_params jsonb, p_market uuid, p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs); end if;
  return (
    with s as (select * from quizbox_league.mastery_subject_rows(merged, p_market, p_period, null)),
    sm as (select * from quizbox_league.mastery_sample(merged, p_market, p_period, null))
    select jsonb_build_object('problems', '[]'::jsonb, 'learners', (select count(distinct learner_user_id) from sm), 'learners_with_counted', (select count(distinct learner_user_id) from sm where counted),
      'evidence', jsonb_build_object('rows', (select count(*) from sm), 'not_eligible', (select count(*) from sm where place = 'NOT_ELIGIBLE'), 'eligible', (select count(*) from sm where counted),
         'in_sample', (select count(*) from sm where place = 'IN_SAMPLE'), 'over_quota', (select count(*) from sm where place = 'OVER_QUOTA'),
         'not_in_a_required_topic', (select count(*) from sm where place = 'NOT_IN_A_REQUIRED_TOPIC')),
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject_node_id', g.subject_node_id, 'title', g.title, 'weight', g.weight, 'topics', g.topics, 'required_questions', g.q,
           'learners_with_sample', g.w, 'official', g.o, 'provisional', g.p) order by g.weight desc, g.title, g.subject_node_id)
         from (select x.subject_node_id, min(x.subject_title) as title, min(x.weight) as weight, min(x.topics) as topics, min(x.quota_total) as q, count(*) filter (where x.counted_questions > 0) as w,
                      count(*) filter (where x.status = 'OFFICIAL') as o, count(*) filter (where x.status <> 'OFFICIAL') as p from s x group by 1) g), '[]'::jsonb),
      'qmi', jsonb_build_object('official', (select count(distinct learner_user_id) from s where qmi_status = 'OFFICIAL'), 'provisional', (select count(distinct learner_user_id) from s where qmi_status <> 'OFFICIAL'))));
end $fn$;

-- The system-generated blueprint (OD-19): per subject its topics, the quota of each, what the bank has, and how much of the sample the bank could ever fill.
create or replace function quizbox_league.mastery_blueprint_json(p_params jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs, 'subjects', '[]'::jsonb); end if;
  return (
    with st as (select * from quizbox_league.mastery_structure(merged)),
    sj as (
      select s.subject_node_id, min(s.subject_title) as title, min(s.weight) as weight, count(s.topic_node_id)::integer as topics, min(s.base_quota) as base_quota, min(s.remainder) as remainder,
             coalesce(sum(s.quota), 0)::integer as quota_total, coalesce(sum(least(s.quota, s.bank_families)), 0)::integer as reachable
        from st s group by 1)
    select jsonb_build_object('problems', '[]'::jsonb, 'system_generated', true, 'sample_cap', (merged ->> 'sample_cap')::integer, 'coverage_threshold_pct', (merged ->> 'coverage_threshold_pct')::numeric,
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject_node_id', j.subject_node_id, 'title', j.title, 'weight', j.weight, 'topics', j.topics, 'base_quota', j.base_quota, 'remainder', j.remainder,
           'required_questions', j.quota_total, 'reachable_questions', j.reachable,
           'reachable_coverage_pct', case when j.quota_total > 0 then round(100.0 * j.reachable / j.quota_total, 2) end,
           'can_reach_threshold', j.quota_total > 0 and j.reachable * 100 >= (merged ->> 'coverage_threshold_pct')::numeric * j.quota_total,
           'topic_detail', coalesce((select jsonb_agg(jsonb_build_object('topic_node_id', t.topic_node_id, 'title', t.topic_title, 'bank_families', t.bank_families, 'quota', t.quota, 'short_by', greatest(t.quota - t.bank_families, 0))
                                       order by t.topic_title, t.topic_node_id) from st t where t.subject_node_id = j.subject_node_id and t.topic_node_id is not null), '[]'::jsonb))
           order by j.weight desc, j.title, j.subject_node_id) from sj j), '[]'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- A learner's subject mastery and QMI in a period, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, or no policy in force, gets null.
create or replace function public.league_mastery_for(p_learner uuid, p_period uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_mastery_on();
  if p_learner is null or p_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then return null; end if;
  v := quizbox_league.policy_active_version(per.market_id, p_code, d);
  if v.id is null then return null; end if;
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'period_id', p_period)
         || quizbox_league.mastery_json(v.parameters, per.market_id, p_period, p_learner);
end $fn$;

-- Administrators: the same for any version, a draft included, for one learner. Also says what approval would still refuse (content_problems). Writes nothing.
create or replace function public.league_mastery_preview(p_version uuid, p_learner uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; merged jsonb; content jsonb := null;
begin
  perform quizbox_league.require_mastery_admin();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  merged := quizbox_league.policy_defaults() || v.parameters;
  if jsonb_array_length(quizbox_league.policy_shape_problems(merged)) = 0 then content := quizbox_league.policy_content_check(merged) -> 'problems'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'content_problems', content)
         || quizbox_league.mastery_json(merged, pol.market_id, p_period, p_learner);
end $fn$;
