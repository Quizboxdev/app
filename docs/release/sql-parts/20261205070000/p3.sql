-- One level of the curriculum with the state of each node and the coverage of its learning indicators. p_node null: the required subjects. The thresholds are an argument so the caller decides which version applies.
create or replace function quizbox_league.curriculum_sufficiency_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_node uuid, p_th jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb; th jsonb := p_th -> 'parameters';
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs); end if;
  if p_node is not null and not exists (select 1 from quizbox_league.curriculum_tree(merged) t where t.node_id = p_node) then raise exception 'LG_NODE_NOT_IN_POLICY' using errcode = '22023'; end if;
  return (
    with ev as materialized (select * from quizbox_league.curriculum_evidence(merged, p_market, p_period, p_learner)),
    tr as materialized (select * from quizbox_league.curriculum_tree(merged)),
    ind as (
      select i.node_id, i.path, quizbox_league.curriculum_state(x.q, x.d, x.aw, x.av, x.ind, th) as st
        from tr i cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[i.node_id]) x
       where i.node_type = 'learning_indicator'),
    kids as (select t.* from tr t where (p_node is null and t.depth = 0) or (p_node is not null and t.parent_id = p_node)),
    ks as (
      select k.node_id, k.node_type, k.title, exists (select 1 from tr c where c.parent_id = k.node_id) as has_children, x.q, x.d, x.aw, x.av, x.ind,
             (select count(*) from ind i where i.path @> array[k.node_id]) as n_ind,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'VERIFIED') as n_ver,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'DEVELOPING') as n_dev,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'INSUFFICIENT_EVIDENCE') as n_ins
        from kids k cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[k.node_id]) x),
    nd as (select t.* from tr t where t.node_id = p_node),
    nx as (
      select n.*, x.q, x.d, x.aw, x.av, x.ind,
             (select count(*) from ind i where i.path @> array[n.node_id]) as n_ind,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'VERIFIED') as n_ver,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'DEVELOPING') as n_dev,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'INSUFFICIENT_EVIDENCE') as n_ins
        from nd n cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[n.node_id]) x)
    select jsonb_build_object('problems', '[]'::jsonb,
      'node', (select jsonb_build_object('node_id', n.node_id, 'node_type', n.node_type, 'title', n.title, 'depth', n.depth, 'subject_node_id', n.subject_node_id,
                 'path', (select jsonb_agg(jsonb_build_object('node_id', t.node_id, 'node_type', t.node_type, 'title', t.title) order by t.depth) from tr t where t.node_id = any(n.path)),
                 'evidence', quizbox_league.curriculum_evidence_json(n.q, n.d, n.aw, n.av, n.ind, th),
                 'coverage', jsonb_build_object('indicators', n.n_ind, 'verified', n.n_ver, 'developing', n.n_dev, 'insufficient_evidence', n.n_ins)) from nx n),
      'children', coalesce((select jsonb_agg(jsonb_build_object('node_id', k.node_id, 'node_type', k.node_type, 'title', k.title, 'has_children', k.has_children,
           'evidence', quizbox_league.curriculum_evidence_json(k.q, k.d, k.aw, k.av, k.ind, th),
           'coverage', jsonb_build_object('indicators', k.n_ind, 'verified', k.n_ver, 'developing', k.n_dev, 'insufficient_evidence', k.n_ins)) order by k.title, k.node_id) from ks k), '[]'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the calls
-- Append a new version of the thresholds of a market. The version applies from p_effective_from (not before the latest version's date), with a reason. Nothing is ever edited.
create or replace function public.league_curriculum_thresholds_set(p_market uuid, p_parameters jsonb, p_effective_from date, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare merged jsonb; probs jsonb; latest quizbox_league.curriculum_thresholds; nid uuid; vno integer;
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_market is null or p_parameters is null or p_effective_from is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_reason is null or length(btrim(p_reason)) < 10 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if not exists (select 1 from public.markets m where m.id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  probs := quizbox_league.curriculum_threshold_problems(p_parameters);
  if jsonb_array_length(probs) > 0 then raise exception 'LG_THRESHOLDS_INVALID' using errcode = '22023', detail = probs::text; end if;
  merged := quizbox_league.curriculum_threshold_defaults() || p_parameters;
  select * into latest from quizbox_league.curriculum_thresholds x where x.market_id = p_market order by x.version_no desc limit 1;
  if found and p_effective_from < latest.effective_from then raise exception 'LG_THRESHOLDS_DATE_ORDER' using errcode = '22023'; end if;
  vno := coalesce(latest.version_no, 0) + 1;
  insert into quizbox_league.curriculum_thresholds(market_id, version_no, parameters, content_hash, effective_from, reason, created_by)
  values (p_market, vno, merged, md5(merged::text), p_effective_from, btrim(p_reason), auth.uid()) returning id into nid;
  perform quizbox_core.audit('league.curriculum_thresholds_set', 'curriculum_thresholds', nid, jsonb_build_object('market_id', p_market, 'version_no', vno, 'effective_from', p_effective_from));
  return jsonb_build_object('version_id', nid, 'version_no', vno, 'effective_from', p_effective_from, 'content_hash', md5(merged::text), 'parameters', merged);
end $fn$;

-- The thresholds that apply in a market on a date (today by default), or the defaults.
create or replace function public.league_curriculum_thresholds_get(p_market uuid, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_market is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return quizbox_league.curriculum_thresholds_for(p_market, coalesce(p_on, (now() at time zone 'UTC')::date));
end $fn$;
