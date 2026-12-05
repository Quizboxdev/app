-- QuizBox Academic League, Phase 03 (slice J): the counted sample, subject mastery and the QuizBox Mastery Index, QMI (migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the formula is 5A of PHASE_03_SCOPE.md, decisions OD-19, OD-20 and OD-25).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * quizbox_league.mastery_nodes / mastery_structure   the system-generated blueprint (OD-19): which topics each required subject has, the quota of each topic, and how many questions the bank has for it;
--   * quizbox_league.mastery_sample                      every ledger row in scope with where it ended up: in the sample, over the topic's quota, outside the required topics, or not eligible (slice I);
--   * quizbox_league.mastery_subject_rows                per learner and subject: counted questions, accuracy, coverage, status, mastery, time; and the learner's QMI on every row;
--   * public.league_mastery_for        a learner's subject mastery and QMI for a period under the policy that applies (the learner, an administrator, or a guardian with consent);
--   * public.league_mastery_preview    administrators: the same for ANY version, a draft included, for one learner;
--   * public.league_mastery_blueprint  administrators: the topics, quotas and bank capacity of a version, and whether the bank can ever fill them;
--   * public.league_mastery_report     administrators: counts only, per subject and for QMI, for a version and an optional period.
-- Ships OFF behind flags.league_scoring_mastery. It also needs the hierarchy, ledger, scoring policy and eligibility flags. Flag off: every function refuses with QB_FEATURE_DISABLED. It scores nobody in public: nothing is stored, ranked or shown.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2D):
--   1. Candidates. The rows slice I says count (eligibility_rows), so integrity, source, independence, enrolment, level and the first-answer-per-family rule are already applied. UNANSWERED rows are graded 0 and stay (OD-17).
--   2. Topics. A required subject's topics are the nodes of type topic below it at any depth (the rule slice H uses to guard n). A topic belongs to the NEAREST required subject above it. A ledger row belongs to the nearest topic at or above its
--      curriculum node. A row whose node is missing, outside the required subjects or above topic level is NOT_IN_A_REQUIRED_TOPIC and is never in a sample.
--   3. Quota. With n topics and sample_cap c: q = floor(c / n) and r = c - n*q. The r topics with the MOST available questions in the bank (distinct families of active, approved or validated questions, ties by topic id) get q + 1, the rest q.
--      The quota depends on the bank, never on the learner, so every learner of a subject faces the same blueprint. More topics than c gives some topics 0 (approval refuses that).
--   4. Sample. Per topic, the most recent counted rows (latest first) up to the topic's quota. The sample of a subject is at most c questions.
--   5. Two numbers always together. Accuracy A = marks awarded / marks available over the sample, times 100, at score_decimals. Coverage V = sample size / sum of quotas, times 100.
--   6. Subject mastery is A, only when V reaches coverage_threshold_pct (default 100): status OFFICIAL. Below that the subject is PROVISIONAL: A is still shown with its counts, and mastery is null. Missing evidence is never a zero.
--   7. QMI = sum over the required subjects of (weight x subject mastery) / 100, using the subject masteries as shown (rounded), then rounded to score_decimals. It is OFFICIAL only when every required subject is OFFICIAL and the weights add to 100; otherwise
--      PROVISIONAL, value null, with the subjects that are missing. Subject weights are percentages.
--   8. Time. For each sample row the server-measured gap (slice G1) is clamped again to the policy's time_floor_seconds and time_cap_seconds from the stored raw gap, so the time is a function of (evidence, policy). Rows with no time (unanswered, challenge
--      answers) are left out of the figures and disclosed (timed_answers). Total seconds and the completion date (the latest sample row) are given for the ranking keys of slice L. Time never changes a score.
-- Limits, stated plainly: tests use stand-in tables, so the real curriculum tree, the real bank and real evidence are NOT exercised; the quota depends on the bank at the time of evaluation (stored results, slice L, will record it); the topics are every topic
-- below the subject, not a per-level list (none exists yet); a subject whose bank cannot fill a topic's quota can never be OFFICIAL (the blueprint reader says so); topic figures are shown with their counts and never ranked on their own.
-- Rollback: supabase/rollback/league_subject_mastery.sql (drops the functions and the flag).
begin;

do $chk$
declare missing text;
begin
  if to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null or to_regprocedure('quizbox_league.require_eligibility_on()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205010000_league_scoring_eligibility.sql first'; end if;
  if to_regclass('quizbox_league.question_ttf') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204220000_league_question_ttf.sql first'; end if;
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('curriculum_nodes', 'id'), ('curriculum_nodes', 'parent_id'), ('curriculum_nodes', 'node_type'), ('curriculum_nodes', 'title'),
                 ('questions', 'id'), ('questions', 'curriculum_node_id'), ('questions', 'duplicate_group_id'), ('questions', 'status'), ('questions', 'validation_status')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_mastery', 'false', 'Academic League: counted sample, subject mastery and the QuizBox Mastery Index (needs the hierarchy, ledger, scoring policy and eligibility flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_mastery_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_eligibility_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_mastery'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_mastery_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_mastery_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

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

-- Per learner and required subject, and the learner's QMI repeated on each of the learner's rows (the qmi_* columns). A learner is every one with a ledger row in scope, and the learner asked for.
create or replace function quizbox_league.mastery_subject_rows(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (learner_user_id uuid, subject_node_id uuid, subject_title text, weight numeric, topics integer, quota_total integer, topics_covered integer, counted_questions integer,
               marks_awarded numeric, marks_available numeric, accuracy_pct numeric, coverage_pct numeric, status text, mastery numeric, timed_answers integer, total_seconds integer, completed_at timestamptz,
               qmi_status text, qmi_value numeric, qmi_weights_sum numeric, qmi_total_seconds integer, qmi_completed_at timestamptz)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  st as (select * from quizbox_league.mastery_structure(p_params)),
  subj as (select s.subject_node_id, min(s.subject_title) as title, min(s.weight) as weight, count(s.topic_node_id)::integer as topics, coalesce(sum(s.quota), 0)::integer as quota_total from st s group by 1),
  sm as (select * from quizbox_league.mastery_sample(p_params, p_market, p_period, p_learner)),
  lr as (select distinct s.learner_user_id from sm s union select p_learner where p_learner is not null),
  ag as (
    select s.learner_user_id, s.subject_node_id, count(*) filter (where s.in_sample)::integer as k, (count(distinct s.topic_node_id) filter (where s.in_sample))::integer as covered,
           coalesce(sum(s.marks_awarded) filter (where s.in_sample), 0) as aw, coalesce(sum(s.marks_available) filter (where s.in_sample), 0) as av,
           (count(s.seconds) filter (where s.in_sample))::integer as timed, (coalesce(sum(s.seconds) filter (where s.in_sample), 0))::integer as secs, max(s.occurred_at) filter (where s.in_sample) as last_at
      from sm s where s.subject_node_id is not null group by 1, 2),
  bs as (
    select l.learner_user_id, j.subject_node_id, j.title, j.weight, j.topics, j.quota_total, coalesce(a.covered, 0) as covered, coalesce(a.k, 0) as k, coalesce(a.aw, 0) as aw, coalesce(a.av, 0) as av,
           coalesce(a.timed, 0) as timed, coalesce(a.secs, 0) as secs, a.last_at,
           (j.quota_total > 0 and coalesce(a.av, 0) > 0 and coalesce(a.k, 0) * 100 >= (pr.p ->> 'coverage_threshold_pct')::numeric * j.quota_total) as official
      from lr l cross join subj j cross join pr left join ag a on a.learner_user_id = l.learner_user_id and a.subject_node_id = j.subject_node_id),
  ms as (select b.*, case when b.official then round(100 * b.aw / b.av, (pr.p ->> 'score_decimals')::integer) end as mastery from bs b cross join pr)
  select m.learner_user_id, m.subject_node_id, m.title, m.weight, m.topics, m.quota_total, m.covered, m.k, m.aw, m.av,
         case when m.av > 0 then round(100 * m.aw / m.av, (pr.p ->> 'score_decimals')::integer) end,
         case when m.quota_total > 0 then round(100.0 * m.k / m.quota_total, 2) end,
         case when m.official then 'OFFICIAL' else 'PROVISIONAL' end, m.mastery, m.timed, m.secs, m.last_at,
         case when bool_and(m.official) over w and sum(m.weight) over w = 100 then 'OFFICIAL' else 'PROVISIONAL' end,
         case when bool_and(m.official) over w and sum(m.weight) over w = 100 then round(sum(m.weight * m.mastery) over w / 100, (pr.p ->> 'score_decimals')::integer) end,
         sum(m.weight) over w, (sum(m.secs) over w)::integer, max(m.last_at) over w
    from ms m cross join pr
  window w as (partition by m.learner_user_id)
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the answers
-- A learner: subjects with their topics, the QMI, and where every row ended up. The parameters are checked first.
create or replace function quizbox_league.mastery_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs, 'subjects', '[]'::jsonb, 'qmi', null, 'evidence', null); end if;
  return (
    with s as (select * from quizbox_league.mastery_subject_rows(merged, p_market, p_period, p_learner) x where x.learner_user_id = p_learner),
    sm as (select * from quizbox_league.mastery_sample(merged, p_market, p_period, p_learner)),
    st as (select * from quizbox_league.mastery_structure(merged)),
    tc as (select z.topic_node_id, count(*) as k, sum(z.marks_awarded) as aw, sum(z.marks_available) as av from sm z where z.in_sample group by 1),
    tp as (
      select t.subject_node_id, jsonb_agg(jsonb_build_object('topic_node_id', t.topic_node_id, 'title', t.topic_title, 'quota', t.quota, 'counted', coalesce(c.k, 0),
               'marks_awarded', coalesce(c.aw, 0), 'marks_available', coalesce(c.av, 0)) order by t.topic_title, t.topic_node_id) as j
        from st t left join tc c on c.topic_node_id = t.topic_node_id where t.topic_node_id is not null group by 1)
    select jsonb_build_object('problems', '[]'::jsonb, 'learner_user_id', p_learner,
      'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject_node_id', x.subject_node_id, 'title', x.subject_title, 'weight', x.weight, 'status', x.status, 'mastery', x.mastery, 'accuracy_pct', x.accuracy_pct,
           'counted_questions', x.counted_questions, 'required_questions', x.quota_total, 'coverage_pct', x.coverage_pct, 'topics', x.topics, 'topics_covered', x.topics_covered,
           'marks_awarded', x.marks_awarded, 'marks_available', x.marks_available,
           'time', jsonb_build_object('timed_answers', x.timed_answers, 'total_seconds', x.total_seconds, 'mean_seconds', case when x.timed_answers > 0 then round(x.total_seconds::numeric / x.timed_answers, 2) end),
           'completed_at', x.completed_at, 'topic_detail', coalesce(tp.j, '[]'::jsonb)) order by x.weight desc, x.subject_title, x.subject_node_id)
         from s x left join tp on tp.subject_node_id = x.subject_node_id), '[]'::jsonb),
      'qmi', coalesce((select jsonb_build_object('status', x.qmi_status, 'value', x.qmi_value, 'weights_sum', x.qmi_weights_sum, 'total_seconds', x.qmi_total_seconds,
           'completed_at', case when x.qmi_status = 'OFFICIAL' then x.qmi_completed_at end,
           'missing_subjects', (select coalesce(jsonb_agg(y.subject_node_id order by y.subject_node_id), '[]'::jsonb) from s y where y.status <> 'OFFICIAL')) from s x limit 1),
         jsonb_build_object('status', 'PROVISIONAL', 'value', null, 'weights_sum', 0, 'total_seconds', 0, 'completed_at', null, 'missing_subjects', '[]'::jsonb)),
      'evidence', jsonb_build_object('rows', (select count(*) from sm), 'not_eligible', (select count(*) from sm where place = 'NOT_ELIGIBLE'), 'eligible', (select count(*) from sm where counted),
         'in_sample', (select count(*) from sm where place = 'IN_SAMPLE'), 'over_quota', (select count(*) from sm where place = 'OVER_QUOTA'),
         'not_in_a_required_topic', (select count(*) from sm where place = 'NOT_IN_A_REQUIRED_TOPIC'))));
end $fn$;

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

-- Administrators: the blueprint of a version, and whether the bank can fill it.
create or replace function public.league_mastery_blueprint(p_version uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; merged jsonb; content jsonb := null;
begin
  perform quizbox_league.require_mastery_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters;
  if jsonb_array_length(quizbox_league.policy_shape_problems(merged)) = 0 then content := quizbox_league.policy_content_check(merged) -> 'problems'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'content_problems', content) || quizbox_league.mastery_blueprint_json(merged);
end $fn$;

-- Administrators: counts only, for every learner of the policy's market (and one period when given).
create or replace function public.league_mastery_report(p_version uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_mastery_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period) || quizbox_league.mastery_report_json(v.parameters, pol.market_id, p_period);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_mastery_on(), quizbox_league.require_mastery_admin(), quizbox_league.mastery_nodes(jsonb), quizbox_league.mastery_structure(jsonb),
  quizbox_league.mastery_sample(jsonb, uuid, uuid, uuid), quizbox_league.mastery_subject_rows(jsonb, uuid, uuid, uuid), quizbox_league.mastery_json(jsonb, uuid, uuid, uuid),
  quizbox_league.mastery_report_json(jsonb, uuid, uuid), quizbox_league.mastery_blueprint_json(jsonb) from public, anon, authenticated;
revoke all on function public.league_mastery_for(uuid, uuid, text, date), public.league_mastery_preview(uuid, uuid, uuid), public.league_mastery_blueprint(uuid), public.league_mastery_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_mastery_for(uuid, uuid, text, date), public.league_mastery_preview(uuid, uuid, uuid), public.league_mastery_blueprint(uuid), public.league_mastery_report(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
