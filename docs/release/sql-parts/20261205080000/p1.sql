-- QuizBox Academic League, Phase 04 (slice P): deficiency detection and recommendations, for administrators, counts first (the ninth part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; scope in docs/academic-league/PHASE_04_SCOPE.md).
-- Adds, with NO change to any existing table, view, trigger, policy, function or grant, NO new table, NO write of any kind and NOTHING SEEDED but one flag:
--   * public.league_curriculum_deficiencies        administrators: for ONE learner, a policy version and a period, which nodes of one level (topic by default) are DEFICIENCIES, which are GAPS IN EVIDENCE, and for each deficiency the practice it points to.
--   * public.league_curriculum_deficiency_counts   administrators: COUNTS ONLY over the learners of a period (a fixed sample with p_limit): for each node of one level, how many learners show a deficiency or a gap, and whether the question bank can serve it.
-- Ships OFF behind flags.league_curriculum_deficiency. It also needs flags.league_curriculum_sufficiency and every flag that needs. Flag off: both functions refuse with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2J).
--   1. The state of a node is exactly slice O's (same evidence, same thresholds, same dated version). Nothing here changes a state or a threshold.
--   2. A node is a DEFICIENCY only on enough evidence: its state is DEVELOPING (not INSUFFICIENT_EVIDENCE) and its accuracy is BELOW deficiency_accuracy_pct (a node exactly at it is not one). A node whose state is INSUFFICIENT_EVIDENCE is a GAP IN EVIDENCE and is
--      never called a deficiency, however poor its few answers. Every other node is OK (VERIFIED, or DEVELOPING at or above the deficiency accuracy).
--   3. The level is chosen by node type (topic by default; the hierarchy is only reliable down to the topic today). Each node is judged on its own evidence including everything below it.
--   4. A recommendation is a FIXED object, never free text: the action PRACTISE_NODE, the node and how many active, approved or validated bank questions sit at or below it (and how many of them this learner has not met). A node with no such question is NOT recommended
--      (recommendable false, reason NO_QUESTIONS_IN_BANK). Nothing is assigned and nothing is sent; no learner, teacher or parent sees any of it.
--   5. The counts call names no learner and returns no learner's figure. Both calls are STABLE and write nothing, not even an audit row. A test proves that nothing changed.
-- Limits, stated plainly: tests use stand-in tables; the real tree, bank and evidence are NOT exercised and the cost over a whole market is unmeasured (use p_limit on Preview first); a deficiency is a statement about evidence and practice, not about a child.
-- Rollback: supabase/rollback/league_curriculum_deficiency.sql (drops the two functions, the helpers and the flag; nothing else was added).


do $chk$
begin
  if to_regprocedure('quizbox_league.require_sufficiency_admin()') is null or to_regprocedure('quizbox_league.curriculum_thresholds_for(uuid,date)') is null
     or to_regprocedure('quizbox_league.curriculum_evidence(jsonb,uuid,uuid,uuid)') is null or to_regprocedure('quizbox_league.curriculum_state(bigint,bigint,numeric,numeric,bigint,jsonb)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205070000_league_curriculum_sufficiency.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_curriculum_deficiency', 'false', 'Academic League: deficiency detection and recommendations for administrators, counts first (needs the curriculum sufficiency flag and its chain)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_deficiency_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_sufficiency_admin();
  if not coalesce(quizbox_core.flag('flags.league_curriculum_deficiency'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.curriculum_node_types() returns text[] language sql immutable set search_path = '' as $fn$
  select array['education_level', 'grade', 'subject', 'strand', 'sub_strand', 'topic', 'subtopic', 'content_standard', 'learning_indicator', 'learning_objective']
$fn$;

-- Each node of one type with its evidence below it, its state under the given thresholds, and its kind: DEFICIENCY, GAP or OK.
create or replace function quizbox_league.curriculum_findings(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_th jsonb, p_type text)
returns table (node_id uuid, title text, node_type text, subject_node_id uuid, depth integer, path uuid[], q bigint, d bigint, aw numeric, av numeric, ind bigint, state text, accuracy numeric, kind text)
language sql stable security definer set search_path = '' as $fn$
  with ev as materialized (select * from quizbox_league.curriculum_evidence(p_params, p_market, p_period, p_learner)),
  nd as (select t.* from quizbox_league.curriculum_tree(p_params) t where t.node_type = p_type),
  s as (
    select n.node_id, n.title, n.node_type, n.subject_node_id, n.depth, n.path, x.q, x.d, x.aw, x.av, x.ind, quizbox_league.curriculum_state(x.q, x.d, x.aw, x.av, x.ind, p_th) as state,
           case when x.av > 0 then 100 * x.aw / x.av end as accuracy
      from nd n cross join lateral (
        select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
          from ev z where z.path @> array[n.node_id]) x)
  select s.node_id, s.title, s.node_type, s.subject_node_id, s.depth, s.path, s.q, s.d, s.aw, s.av, s.ind, s.state, s.accuracy,
         case when s.state = 'INSUFFICIENT_EVIDENCE' then 'GAP'
              when s.state = 'DEVELOPING' and s.accuracy < (p_th ->> 'deficiency_accuracy_pct')::numeric then 'DEFICIENCY'
              else 'OK' end
    from s
$fn$;

-- The bank behind each node of one type: active, approved or validated questions at or below it, and (for a learner) how many of them the learner has no ledger answer for.
create or replace function quizbox_league.curriculum_bank(p_params jsonb, p_type text, p_learner uuid)
returns table (node_id uuid, bank_questions bigint, unseen_questions bigint)
language sql stable security definer set search_path = '' as $fn$
  with tr as materialized (select * from quizbox_league.curriculum_tree(p_params)),
  bk as materialized (
    select q.id, t.path from public.questions q join tr t on t.node_id = q.curriculum_node_id
     where q.status::text = 'active' and lower(coalesce(q.validation_status, '')) in ('approved', 'validated')),
  seen as materialized (select distinct l.question_id from quizbox_league.evidence_ledger l where p_learner is not null and l.learner_user_id = p_learner and l.question_id is not null)
  select n.node_id, count(b.id), case when p_learner is not null then count(b.id) filter (where b.id not in (select question_id from seen)) end
    from tr n left join bk b on b.path @> array[n.node_id]
   where n.node_type = p_type
   group by n.node_id
$fn$;

-- The recommendation as a fixed object. A node with no bank question is not recommended.
create or replace function quizbox_league.curriculum_recommendation(p_node uuid, p_title text, p_bank bigint, p_unseen bigint) returns jsonb language sql immutable set search_path = '' as $fn$
  select case when p_bank > 0
    then jsonb_build_object('recommendable', true, 'action', 'PRACTISE_NODE', 'node_id', p_node, 'node_title', p_title, 'bank_questions', p_bank, 'unseen_questions', p_unseen)
    else jsonb_build_object('recommendable', false, 'action', null, 'reason', 'NO_QUESTIONS_IN_BANK', 'node_id', p_node, 'node_title', p_title, 'bank_questions', 0, 'unseen_questions', 0) end
$fn$;
