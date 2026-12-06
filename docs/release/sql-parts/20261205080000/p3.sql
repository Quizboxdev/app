create or replace function public.league_curriculum_deficiency_counts(p_version uuid, p_period uuid, p_node_type text default 'topic', p_on date default null, p_limit integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; th jsonb; merged jsonb; probs jsonb; res jsonb; total integer; looked integer;
begin
  perform quizbox_league.require_deficiency_admin();
  if p_period is null or p_node_type is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_limit is not null and p_limit < 1 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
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
  select count(distinct x.learner_user_id)::integer into total from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period;
  with lrn as (
    select y.learner_user_id as l from (select distinct x.learner_user_id from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period) y
     order by md5(y.learner_user_id::text), y.learner_user_id limit coalesce(p_limit, 2147483647)),
  f as materialized (select lrn.l, g.node_id, g.kind from lrn cross join lateral quizbox_league.curriculum_findings(merged, pol.market_id, p_period, lrn.l, th -> 'parameters', p_node_type) g),
  b as materialized (select * from quizbox_league.curriculum_bank(merged, p_node_type, null)),
  nd as (select t.node_id, t.title, t.subject_node_id from quizbox_league.curriculum_tree(merged) t where t.node_type = p_node_type),
  pernode as (
    select n.node_id, n.title, n.subject_node_id, b.bank_questions,
           count(f.l) as learners, count(f.l) filter (where f.kind = 'DEFICIENCY') as deficient, count(f.l) filter (where f.kind = 'GAP') as gaps, count(f.l) filter (where f.kind = 'OK') as ok
      from nd n join b on b.node_id = n.node_id left join f on f.node_id = n.node_id
     group by n.node_id, n.title, n.subject_node_id, b.bank_questions),
  lst as (select * from pernode order by deficient desc, gaps desc, title, node_id limit 200)
  select jsonb_build_object('version_id', v.id, 'period_id', p_period, 'node_type', p_node_type, 'thresholds', th, 'problems', '[]'::jsonb, 'writes_nothing', true,
    'learners_total', total, 'learners_looked_at', (select count(*) from lrn), 'sample_limit', p_limit,
    'learners_with_a_deficiency', (select count(distinct l) from f where kind = 'DEFICIENCY'),
    'deficiencies', (select count(*) from f where kind = 'DEFICIENCY'),
    'deficiencies_without_bank', (select count(*) from f join b on b.node_id = f.node_id where f.kind = 'DEFICIENCY' and b.bank_questions = 0),
    'gaps_in_evidence', (select count(*) from f where kind = 'GAP'),
    'nodes_total', (select count(*) from pernode), 'nodes_with_a_deficiency', (select count(*) from pernode where deficient > 0), 'nodes_listed', (select count(*) from lst),
    'nodes', coalesce((select jsonb_agg(jsonb_build_object('node_id', n.node_id, 'title', n.title, 'subject_node_id', n.subject_node_id, 'bank_questions', n.bank_questions, 'learners', n.learners,
                                                           'with_deficiency', n.deficient, 'with_gap_in_evidence', n.gaps, 'ok', n.ok, 'recommendable', n.deficient > 0 and n.bank_questions > 0)
                                       order by n.deficient desc, n.gaps desc, n.title, n.node_id) from lst n), '[]'::jsonb))
  into res;
  return res;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_deficiency_admin(), quizbox_league.curriculum_node_types(), quizbox_league.curriculum_findings(jsonb, uuid, uuid, uuid, jsonb, text),
  quizbox_league.curriculum_bank(jsonb, text, uuid), quizbox_league.curriculum_recommendation(uuid, text, bigint, bigint) from public, anon, authenticated;
revoke all on function public.league_curriculum_deficiencies(uuid, uuid, uuid, text, date, integer), public.league_curriculum_deficiency_counts(uuid, uuid, text, date, integer) from public, anon, authenticated;
grant execute on function public.league_curriculum_deficiencies(uuid, uuid, uuid, text, date, integer), public.league_curriculum_deficiency_counts(uuid, uuid, text, date, integer) to authenticated;


notify pgrst, 'reload schema';
