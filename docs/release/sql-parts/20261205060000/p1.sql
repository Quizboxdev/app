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
