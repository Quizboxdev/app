-- QuizBox Academic League, Phase 04 (slice N): the curriculum drill-down reader (the seventh part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-30, proposed in docs/academic-league/PHASE_04_SCOPE.md).
-- Adds, with NO change to any existing table, view, trigger, policy, function or grant, and NOTHING SEEDED but one flag:
--   * quizbox_league.question_indicator_links   one new private table, EMPTY: further indicators a question also evidences (OD-30). Nothing writes to it in this slice.
--   * public.league_curriculum_drilldown        administrators: for a policy version, a learner and a period, the curriculum from the required subjects down (subject, strand, sub-strand, topic, ...),
--                                               one level at a time: the children of a node, each with its marks, plus the node's own evidence and, for a node, the answers behind it.
--   * public.league_curriculum_shape            administrators: counts only, what the real curriculum looks like below the required subjects (nodes by type, with bank questions, with evidence).
-- Ships OFF behind flags.league_curriculum_drilldown. It also needs every flag slices A to J need (it reads the eligibility rule and the mastery sample); it does not need the flags of slices K to M. Flag off: refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.11).
--   1. Both calls are STABLE: they write nothing, not even an audit row. Administrators only. Nothing is shown to a learner, teacher or parent.
--   2. Every ledger row sits on ONE node, the node of its question, and counts there once. A node's total is the rows on the node and on every node below it; so a node always equals its own rows plus its children,
--      and the answer says whether that holds (reconciles). Rows on no required subject are reported as "unplaced" at the top and never hidden.
--   3. A row that a question's links also place under another indicator is LISTED under that indicator, marked shared, and adds nothing to any total.
--   4. Missing evidence is never zero: a node with no marks available has a null accuracy and a count of answers of 0.
--   5. Two figures sit side by side: what the learner's evidence was in the sample that makes the QMI (in_sample, the figure the subject score uses) and everything that was eligible (eligible).
--   6. A node nested in another required subject belongs to the nearer subject, as in the subject mastery (slice J).
-- Limits, stated plainly: tests use stand-in tables; the real curriculum tree, bank and evidence are NOT exercised. No state (insufficient, developing, verified) is given yet: that is slice O and needs the owner's answer on OD-29.
-- Rollback: supabase/rollback/league_curriculum_drilldown.sql (drops the two functions, the helpers, the empty table and the flag).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.require_mastery_on()') is null or to_regprocedure('quizbox_league.mastery_sample(jsonb,uuid,uuid,uuid)') is null
     or to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null or to_regprocedure('quizbox_league.policy_shape_problems(jsonb)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205020000_league_subject_mastery.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_curriculum_drilldown', 'false', 'Academic League: the administrator curriculum drill-down and shape report (needs the hierarchy, ledger, scoring policy, eligibility and mastery flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- Further indicators a question also evidences (OD-30). The question's own node stays its primary node; a link never moves marks.
create table if not exists quizbox_league.question_indicator_links (
  question_id uuid not null references public.questions(id) on delete cascade,
  node_id uuid not null references public.curriculum_nodes(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid,
  primary key (question_id, node_id)
);
alter table quizbox_league.question_indicator_links enable row level security;
revoke all on table quizbox_league.question_indicator_links from public, anon, authenticated;

create or replace function quizbox_league.require_drilldown_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_mastery_on();
  if not coalesce(quizbox_core.flag('flags.league_curriculum_drilldown'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- The curriculum below the required subjects of a policy: one row per node, with its subject, depth (0 is the subject) and the path from the subject down to it.
-- A node reachable from two required subjects belongs to the nearer one (smaller depth, then the lower subject id), exactly as quizbox_league.mastery_nodes decides.
create or replace function quizbox_league.curriculum_tree(p_params jsonb)
returns table (node_id uuid, parent_id uuid, subject_node_id uuid, node_type text, title text, depth integer, path uuid[])
language sql stable security definer set search_path = '' as $fn$
  with recursive pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  req as (select distinct (e ->> 'subject_node_id')::uuid as sid
            from pr, jsonb_array_elements(case when jsonb_typeof(pr.p -> 'required_subjects') = 'array' then pr.p -> 'required_subjects' else '[]'::jsonb end) e),
  w(node_id, parent_id, subject_node_id, depth, path) as (
    select c.id, null::uuid, c.id, 0, array[c.id] from req r join public.curriculum_nodes c on c.id = r.sid
    union all
    select c.id, w.node_id, w.subject_node_id, w.depth + 1, w.path || c.id from w join public.curriculum_nodes c on c.parent_id = w.node_id where w.depth < 12 and not (c.id = any(w.path))),
  pick as (select distinct on (w.node_id) w.* from w order by w.node_id, w.depth, w.subject_node_id)
  select p.node_id, p.parent_id, p.subject_node_id, lower(n.node_type), n.title, p.depth, p.path from pick p join public.curriculum_nodes n on n.id = p.node_id
$fn$;

-- Every ledger row in scope with the node it sits on, the path of that node (null when it sits on no required subject), and its place in the subject sample (slice J).
create or replace function quizbox_league.curriculum_rows(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (ledger_id uuid, node_id uuid, path uuid[], counted boolean, reason text, place text, outcome text, occurred_at timestamptz, question_id uuid, marks_awarded numeric, marks_available numeric)
language sql stable security definer set search_path = '' as $fn$
  select e.ledger_id, e.curriculum_node_id, t.path, e.counted, e.reason, m.place, e.outcome, e.occurred_at, e.question_id, e.marks_awarded, e.marks_available
    from quizbox_league.eligibility_rows(p_params, p_market, p_period, p_learner) e
    left join quizbox_league.curriculum_tree(p_params) t on t.node_id = e.curriculum_node_id
    left join quizbox_league.mastery_sample(p_params, p_market, p_period, p_learner) m on m.ledger_id = e.ledger_id
$fn$;

-- The figures of a set of rows. A set with no marks available has a null accuracy, never zero.
create or replace function quizbox_league.curriculum_stats_json(a bigint, e bigint, ea numeric, ev numeric, s bigint, sa numeric, sv numeric, dp integer) returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object('answers', a, 'eligible', e, 'eligible_marks_awarded', ea, 'eligible_marks_available', ev,
    'eligible_accuracy_pct', case when ev > 0 then round(100 * ea / ev, dp) end,
    'in_sample', s, 'in_sample_marks_awarded', sa, 'in_sample_marks_available', sv,
    'in_sample_accuracy_pct', case when sv > 0 then round(100 * sa / sv, dp) end)
$fn$;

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

commit;
notify pgrst, 'reload schema';
