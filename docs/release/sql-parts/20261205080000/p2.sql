-- ---------------------------------------------------------------------------------------------------------------------------------- the calls
create or replace function public.league_curriculum_deficiencies(p_version uuid, p_learner uuid, p_period uuid, p_node_type text default 'topic', p_on date default null, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; th jsonb; merged jsonb; probs jsonb; res jsonb;
begin
  perform quizbox_league.require_deficiency_admin();
  if p_learner is null or p_period is null or p_node_type is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if not (p_node_type = any(quizbox_league.curriculum_node_types())) then raise exception 'LG_NODE_TYPE_INVALID' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('version_id', v.id, 'problems', probs); end if;
  th := quizbox_league.curriculum_thresholds_for(pol.market_id, coalesce(p_on, (now() at time zone 'UTC')::date));
  with f as materialized (select * from quizbox_league.curriculum_findings(merged, pol.market_id, p_period, p_learner, th -> 'parameters', p_node_type)),
  b as materialized (select * from quizbox_league.curriculum_bank(merged, p_node_type, p_learner)),
  j as (
    select f.*, b.bank_questions, b.unseen_questions, quizbox_league.curriculum_recommendation(f.node_id, f.title, b.bank_questions, b.unseen_questions) as rec,
           (select jsonb_agg(jsonb_build_object('node_id', t.node_id, 'node_type', t.node_type, 'title', t.title) order by t.depth) from quizbox_league.curriculum_tree(merged) t where t.node_id = any(f.path)) as trail
      from f join b on b.node_id = f.node_id),
  item as (
    select j.kind, j.accuracy, j.title, j.node_id, j.rec,
           jsonb_build_object('node_id', j.node_id, 'node_type', j.node_type, 'title', j.title, 'subject_node_id', j.subject_node_id, 'path', j.trail, 'evidence', quizbox_league.curriculum_evidence_json(j.q, j.d, j.aw, j.av, j.ind, th -> 'parameters'),
                              'bank_questions', j.bank_questions, 'recommendation', case when j.kind = 'DEFICIENCY' then j.rec end) as doc
      from j where j.kind <> 'OK')
  select jsonb_build_object('version_id', v.id, 'period_id', p_period, 'learner_user_id', p_learner, 'node_type', p_node_type, 'thresholds', th, 'problems', '[]'::jsonb,
    'summary', jsonb_build_object('nodes', (select count(*) from j), 'deficiencies', (select count(*) from j where kind = 'DEFICIENCY'), 'gaps_in_evidence', (select count(*) from j where kind = 'GAP'),
                                  'ok', (select count(*) from j where kind = 'OK'), 'recommendable', (select count(*) from j where kind = 'DEFICIENCY' and bank_questions > 0)),
    'deficiencies', coalesce((select jsonb_agg(i.doc order by i.accuracy, i.title, i.node_id) from (select * from item where kind = 'DEFICIENCY' order by accuracy, title, node_id limit p_limit) i), '[]'::jsonb),
    'gaps', coalesce((select jsonb_agg(i.doc order by i.title, i.node_id) from (select * from item where kind = 'GAP' order by title, node_id limit p_limit) i), '[]'::jsonb),
    'lists_truncated', jsonb_build_object('deficiencies', (select count(*) from j where kind = 'DEFICIENCY') > p_limit, 'gaps', (select count(*) from j where kind = 'GAP') > p_limit))
  into res;
  return res;
end $fn$;
