-- ---------------------------------------------------------------------------------------------------------------------------------- the blueprint
-- Every node below a required subject (any type, at most 12 levels deep) with the required subject it belongs to (the nearest one) and its nearest topic at or above it (null above topic level).
create or replace function quizbox_league.mastery_nodes(p_params jsonb)
returns table (node_id uuid, subject_node_id uuid, topic_node_id uuid)
language sql stable security definer set search_path = '' as $fn$
  with recursive pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  req as (select distinct (e ->> 'subject_node_id')::uuid as sid
            from pr, jsonb_array_elements(case when jsonb_typeof(pr.p -> 'required_subjects') = 'array' then pr.p -> 'required_subjects' else '[]'::jsonb end) e),
  w(root, id, topic_id, depth) as (
    select r.sid, c.id, case when lower(c.node_type) = 'topic' then c.id end, 1 from req r join public.curriculum_nodes c on c.parent_id = r.sid
    union all
    select w.root, c.id, case when lower(c.node_type) = 'topic' then c.id else w.topic_id end, w.depth + 1 from w join public.curriculum_nodes c on c.parent_id = w.id where w.depth < 12)
  select distinct on (w.id) w.id, w.root, w.topic_id from w order by w.id, w.depth, w.root
$fn$;

-- One row per required subject and topic (a subject with no topic has one row with null topic): weight, n topics, q and r, the bank's available families, the rank that decides who gets the remainder, and the quota.
create or replace function quizbox_league.mastery_structure(p_params jsonb)
returns table (subject_node_id uuid, subject_title text, weight numeric, topic_node_id uuid, topic_title text, topics integer, base_quota integer, remainder integer, bank_families integer, bank_rank integer, quota integer)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  cap as (select (pr.p ->> 'sample_cap')::integer as v from pr),
  req as (select (e ->> 'subject_node_id')::uuid as sid, (e ->> 'weight')::numeric as w
            from pr, jsonb_array_elements(case when jsonb_typeof(pr.p -> 'required_subjects') = 'array' then pr.p -> 'required_subjects' else '[]'::jsonb end) e),
  nodes as (select * from quizbox_league.mastery_nodes(p_params)),
  topics as (select distinct n.subject_node_id, n.topic_node_id from nodes n where n.topic_node_id is not null),
  bank as (
    select n.topic_node_id, count(distinct coalesce(nullif(btrim(q.duplicate_group_id), ''), 'q:' || q.id::text))::integer as k
      from nodes n join public.questions q on q.curriculum_node_id = n.node_id
     where n.topic_node_id is not null and q.status::text = 'active' and lower(coalesce(q.validation_status, '')) in ('approved', 'validated')
     group by n.topic_node_id),
  cnt as (select t.subject_node_id, count(*)::integer as n from topics t group by 1),
  rd as (
    select t.subject_node_id, t.topic_node_id, c.n, cap.v / c.n as q, cap.v - c.n * (cap.v / c.n) as r, coalesce(b.k, 0) as k,
           (row_number() over (partition by t.subject_node_id order by coalesce(b.k, 0) desc, t.topic_node_id))::integer as rk
      from topics t join cnt c on c.subject_node_id = t.subject_node_id cross join cap left join bank b on b.topic_node_id = t.topic_node_id)
  select r.sid, ns.title, r.w, rd.topic_node_id, nt.title, coalesce(rd.n, 0), rd.q, rd.r, rd.k, rd.rk, rd.q + case when rd.rk <= rd.r then 1 else 0 end
    from req r
    left join public.curriculum_nodes ns on ns.id = r.sid
    left join rd on rd.subject_node_id = r.sid
    left join public.curriculum_nodes nt on nt.id = rd.topic_node_id
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the sample
-- Every ledger row in scope (the rows of eligibility_rows) with its place: IN_SAMPLE, OVER_QUOTA (a counted row older than the topic's quota allows), NOT_IN_A_REQUIRED_TOPIC, or NOT_ELIGIBLE (reason from slice I).
-- p_params must already be valid. seconds is the stored raw gap clamped to the policy's floor and cap, or null when the answer has no server time.
create or replace function quizbox_league.mastery_sample(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (learner_user_id uuid, ledger_id uuid, occurred_at timestamptz, outcome text, reason text, counted boolean, subject_node_id uuid, topic_node_id uuid, quota integer, rn integer, in_sample boolean, place text,
               marks_awarded numeric, marks_available numeric, seconds integer)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  mp as (select * from quizbox_league.mastery_nodes(p_params)),
  qt as (select distinct s.subject_node_id, s.topic_node_id, s.quota from quizbox_league.mastery_structure(p_params) s where s.topic_node_id is not null),
  pl as (select e.*, m.subject_node_id as sid, m.topic_node_id as tid from quizbox_league.eligibility_rows(p_params, p_market, p_period, p_learner) e left join mp m on m.node_id = e.curriculum_node_id),
  rk as (
    select x.ledger_id, x.sid, x.tid, t.quota,
           (row_number() over (partition by x.learner_user_id, x.tid order by x.occurred_at desc, x.ledger_id desc))::integer as rn
      from pl x join qt t on t.topic_node_id = x.tid and t.subject_node_id = x.sid
     where x.counted and x.tid is not null)
  select pl.learner_user_id, pl.ledger_id, pl.occurred_at, pl.outcome, pl.reason, pl.counted, rk.sid, rk.tid, rk.quota, rk.rn, coalesce(rk.rn <= rk.quota, false),
         case when not pl.counted then 'NOT_ELIGIBLE' when rk.rn is null then 'NOT_IN_A_REQUIRED_TOPIC' when rk.rn <= rk.quota then 'IN_SAMPLE' else 'OVER_QUOTA' end,
         pl.marks_awarded, pl.marks_available,
         case when t.measured = 'SERVER_GAP' then least(greatest(t.raw_gap_seconds, (pr.p ->> 'time_floor_seconds')::integer), (pr.p ->> 'time_cap_seconds')::integer) end
    from pl cross join pr
    left join rk on rk.ledger_id = pl.ledger_id
    left join quizbox_league.question_ttf t on t.ledger_id = pl.ledger_id
$fn$;
