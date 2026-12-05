-- One level of the drill-down. p_node null: the required subjects, and "own" is the rows on no required subject. p_node given: that node's children, its own rows, its path, and the answers behind it.
create or replace function quizbox_league.curriculum_drill_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_node uuid, p_limit integer) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb; dp integer;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs); end if;
  dp := (merged ->> 'score_decimals')::integer;
  if p_node is not null then
    if not exists (select 1 from quizbox_league.curriculum_tree(merged) t where t.node_id = p_node) then raise exception 'LG_NODE_NOT_IN_POLICY' using errcode = '22023'; end if;
  end if;
  return (
    with r as materialized (select * from quizbox_league.curriculum_rows(merged, p_market, p_period, p_learner)),
    tr as materialized (select * from quizbox_league.curriculum_tree(merged)),
    kids as (select t.* from tr t where (p_node is null and t.depth = 0) or (p_node is not null and t.parent_id = p_node)),
    ks as (
      select k.node_id, k.node_type, k.title, exists (select 1 from tr c where c.parent_id = k.node_id) as has_children, x.a, x.e, x.ea, x.ev, x.s, x.sa, x.sv
        from kids k cross join lateral (
          select count(*) as a, count(*) filter (where z.counted) as e, coalesce(sum(z.marks_awarded) filter (where z.counted), 0) as ea, coalesce(sum(z.marks_available) filter (where z.counted), 0) as ev,
                 count(*) filter (where z.place = 'IN_SAMPLE') as s, coalesce(sum(z.marks_awarded) filter (where z.place = 'IN_SAMPLE'), 0) as sa, coalesce(sum(z.marks_available) filter (where z.place = 'IN_SAMPLE'), 0) as sv
            from r z where z.path @> array[k.node_id]) x),
    tot as (
      select count(*) as a, count(*) filter (where z.counted) as e, coalesce(sum(z.marks_awarded) filter (where z.counted), 0) as ea, coalesce(sum(z.marks_available) filter (where z.counted), 0) as ev,
             count(*) filter (where z.place = 'IN_SAMPLE') as s, coalesce(sum(z.marks_awarded) filter (where z.place = 'IN_SAMPLE'), 0) as sa, coalesce(sum(z.marks_available) filter (where z.place = 'IN_SAMPLE'), 0) as sv
        from r z where p_node is null or z.path @> array[p_node]),
    own as (
      select count(*) as a, count(*) filter (where z.counted) as e, coalesce(sum(z.marks_awarded) filter (where z.counted), 0) as ea, coalesce(sum(z.marks_available) filter (where z.counted), 0) as ev,
             count(*) filter (where z.place = 'IN_SAMPLE') as s, coalesce(sum(z.marks_awarded) filter (where z.place = 'IN_SAMPLE'), 0) as sa, coalesce(sum(z.marks_available) filter (where z.place = 'IN_SAMPLE'), 0) as sv
        from r z where (p_node is null and z.path is null) or (p_node is not null and z.node_id = p_node)),
    kt as (select coalesce(sum(a), 0) as a, coalesce(sum(e), 0) as e, coalesce(sum(ea), 0) as ea, coalesce(sum(ev), 0) as ev, coalesce(sum(s), 0) as s, coalesce(sum(sa), 0) as sa, coalesce(sum(sv), 0) as sv from ks),
    lst as (
      select * from (
        select z.ledger_id, z.question_id, z.outcome, z.occurred_at, z.marks_awarded, z.marks_available, z.counted, z.reason, z.place, false as shared from r z where z.node_id = p_node
        union all
        select z.ledger_id, z.question_id, z.outcome, z.occurred_at, z.marks_awarded, z.marks_available, z.counted, z.reason, z.place, true
          from r z where z.node_id is distinct from p_node and exists (select 1 from quizbox_league.question_indicator_links l where l.question_id = z.question_id and l.node_id = p_node)) u
       where p_node is not null order by u.occurred_at, u.ledger_id limit p_limit)
    select jsonb_build_object('problems', '[]'::jsonb,
      'node', case when p_node is null then null else (select jsonb_build_object('node_id', n.node_id, 'node_type', n.node_type, 'title', n.title, 'depth', n.depth, 'subject_node_id', n.subject_node_id,
              'path', (select jsonb_agg(jsonb_build_object('node_id', t.node_id, 'node_type', t.node_type, 'title', t.title) order by t.depth) from tr t where t.node_id = any(n.path))) from tr n where n.node_id = p_node) end,
      'total', (select quizbox_league.curriculum_stats_json(a, e, ea, ev, s, sa, sv, dp) from tot),
      'own', (select quizbox_league.curriculum_stats_json(a, e, ea, ev, s, sa, sv, dp) from own),
      'children', coalesce((select jsonb_agg(jsonb_build_object('node_id', k.node_id, 'node_type', k.node_type, 'title', k.title, 'has_children', k.has_children,
           'total', quizbox_league.curriculum_stats_json(k.a, k.e, k.ea, k.ev, k.s, k.sa, k.sv, dp)) order by k.title, k.node_id) from ks k), '[]'::jsonb),
      'reconciles', (select t.a = o.a + c.a and t.e = o.e + c.e and t.ea = o.ea + c.ea and t.ev = o.ev + c.ev and t.s = o.s + c.s and t.sa = o.sa + c.sa and t.sv = o.sv + c.sv from tot t, own o, kt c),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('ledger_id', l.ledger_id, 'question_id', l.question_id, 'outcome', l.outcome, 'occurred_at', l.occurred_at, 'marks_awarded', l.marks_awarded,
           'marks_available', l.marks_available, 'counted', l.counted, 'reason', l.reason, 'place', l.place, 'shared', l.shared) order by l.occurred_at, l.ledger_id) from lst l), '[]'::jsonb)));
end $fn$;

-- Counts only: what the curriculum below the required subjects looks like, and how much of it has bank questions and evidence. No learner is named and no figure of a learner is returned.
create or replace function quizbox_league.curriculum_shape_json(p_params jsonb, p_market uuid, p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs); end if;
  return (
    with tr as materialized (select * from quizbox_league.curriculum_tree(merged)),
    bk as (select distinct q.curriculum_node_id as node_id from public.questions q where q.status::text = 'active' and lower(coalesce(q.validation_status, '')) in ('approved', 'validated') and q.curriculum_node_id is not null),
    ev as (select distinct l.curriculum_node_id as node_id from quizbox_league.evidence_ledger l where l.market_id = p_market and (p_period is null or l.period_id = p_period) and l.curriculum_node_id is not null),
    nd as (select t.*, (b.node_id is not null) as has_bank, (e.node_id is not null) as has_evidence from tr t left join bk b on b.node_id = t.node_id left join ev e on e.node_id = t.node_id)
    select jsonb_build_object('problems', '[]'::jsonb, 'nodes', (select count(*) from nd), 'max_depth', (select max(depth) from nd),
      'by_type', coalesce((select jsonb_agg(jsonb_build_object('node_type', g.node_type, 'nodes', g.n, 'with_bank_questions', g.b, 'with_evidence', g.e) order by g.node_type)
                             from (select node_type, count(*) as n, count(*) filter (where has_bank) as b, count(*) filter (where has_evidence) as e from nd group by 1) g), '[]'::jsonb),
      'by_subject', coalesce((select jsonb_agg(jsonb_build_object('subject_node_id', g.subject_node_id, 'title', g.title, 'nodes', g.n, 'learning_indicators', g.i, 'with_bank_questions', g.b, 'with_evidence', g.e) order by g.title, g.subject_node_id)
                             from (select subject_node_id, min(title) filter (where depth = 0) as title, count(*) as n, count(*) filter (where node_type = 'learning_indicator') as i, count(*) filter (where has_bank) as b, count(*) filter (where has_evidence) as e
                                     from nd group by 1) g), '[]'::jsonb)));
end $fn$;
