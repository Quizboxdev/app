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
