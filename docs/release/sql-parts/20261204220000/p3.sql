-- ---------------------------------------------------------------------------------------------------------------------------------- a learner's time figures
-- p_from and p_to are inclusive UTC dates. Reads only; no access check here (the public function does it).
create or replace function quizbox_league.time_figures(p_learner uuid, p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  if p_from is not null and p_to is not null and p_from > p_to then raise exception 'LG_RANGE_INVALID' using errcode = '22023'; end if;
  with e as (
    select l.id, l.outcome, l.curriculum_node_id as node_id, w.attempt_id, coalesce(st.integrity_status, 'UNREVIEWED') as integrity_status,
           t.measured, t.seconds, t.client_seconds, t.cap_seconds, t.floor_seconds
      from quizbox_league.evidence_ledger l
      left join quizbox_league.question_ttf t on t.ledger_id = l.id
      left join quizbox_league.evidence_with_attempt w on w.ledger_id = l.id and w.learner_user_id = p_learner
      left join lateral (select x.integrity_status from quizbox_league.evidence_status_events x where x.ledger_id = l.id order by x.seq desc limit 1) st on true
     where l.learner_user_id = p_learner
       and (p_from is null or (l.occurred_at at time zone 'UTC')::date >= p_from)
       and (p_to is null or (l.occurred_at at time zone 'UTC')::date <= p_to)
  ), c as (select * from e where integrity_status <> 'EXCLUDED'),
  timed as (select * from c where measured = 'SERVER_GAP'),
  up as (
    select * from (
      with recursive climb(start_id, id, parent_id, node_type, depth) as (
        select n.id, n.id, n.parent_id, n.node_type, 0 from public.curriculum_nodes n where n.id in (select node_id from timed where node_id is not null)
        union all
        select u.start_id, p.id, p.parent_id, p.node_type, u.depth + 1 from climb u join public.curriculum_nodes p on p.id = u.parent_id where u.depth < 12)
      select * from climb) z
  ), topic as (select distinct on (start_id) start_id, id from up where node_type = 'topic' order by start_id, depth),
  subj as (select distinct on (start_id) start_id, id from up where node_type = 'subject' order by start_id, depth),
  tt as (select t.*, tp.id as topic_id, sj.id as subject_id from timed t left join topic tp on tp.start_id = t.node_id left join subj sj on sj.start_id = t.node_id)
  select jsonb_build_object(
    'learner_user_id', p_learner,
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'day_basis', 'UTC'),
    'measured_by', 'SERVER_GAP',
    'overall', jsonb_build_object('timed_answers', (select count(*) from tt), 'total_seconds', (select coalesce(sum(seconds), 0) from tt),
                                  'mean_seconds', (select round(avg(seconds), 2) from tt), 'median_seconds', (select (percentile_cont(0.5) within group (order by seconds))::numeric(10, 2) from tt)),
    'by_subject', coalesce((select jsonb_object_agg(g.subject_id::text, jsonb_build_object('title', n.title, 'timed_answers', g.k, 'mean_seconds', g.m))
                              from (select subject_id, count(*) k, round(avg(seconds), 2) m from tt where subject_id is not null group by 1) g join public.curriculum_nodes n on n.id = g.subject_id), '{}'::jsonb),
    'by_topic', coalesce((select jsonb_object_agg(g.topic_id::text, jsonb_build_object('title', n.title, 'timed_answers', g.k, 'mean_seconds', g.m))
                            from (select topic_id, count(*) k, round(avg(seconds), 2) m from tt where topic_id is not null group by 1) g join public.curriculum_nodes n on n.id = g.topic_id), '{}'::jsonb),
    'disclosure', jsonb_build_object(
      'rows_in_range', (select count(*) from e),
      'excluded_rows', (select count(*) from e where integrity_status = 'EXCLUDED'),
      'answered_rows', (select count(*) from c where outcome <> 'UNANSWERED'),
      'timed_answers', (select count(*) from timed),
      'answered_without_time', (select count(*) from c where outcome <> 'UNANSWERED' and attempt_id is not null and measured is distinct from 'SERVER_GAP'),
      'answered_not_from_attempts', (select count(*) from c where outcome <> 'UNANSWERED' and attempt_id is null),
      'unanswered_rows', (select count(*) from c where outcome = 'UNANSWERED'),
      'timed_without_subject', (select count(*) from tt where subject_id is null),
      'timed_without_topic', (select count(*) from tt where topic_id is null),
      'at_floor', (select count(*) from timed where seconds = floor_seconds),
      'at_cap', (select count(*) from timed where seconds = cap_seconds),
      'browser_mean_seconds_for_comparison', (select round(avg(client_seconds), 2) from timed))) into r;
  return r;
end $fn$;

create or replace function public.league_time_for(p_learner uuid, p_from date default null, p_to date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_time_on();
  if p_learner is null or not quizbox_league.sees_all(p_learner) then return '{}'::jsonb; end if;
  return quizbox_league.time_figures(p_learner, p_from, p_to);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator: mean time per question across learners
-- Only questions answered (and timed) by at least p_min_learners different learners are shown, so one learner's pace cannot be read off. Descriptive: nothing here is a difficulty calibration.
create or replace function public.league_question_time_stats(p_min_learners integer default 5, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_time_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_min_learners is null or p_min_learners < 2 or p_limit is null or p_limit < 1 or p_limit > 1000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  select jsonb_build_object('min_learners', p_min_learners, 'note', 'descriptive only; not a difficulty calibration',
    'questions', coalesce((select jsonb_agg(jsonb_build_object('question_id', z.question_id, 'timed_answers', z.n, 'learners', z.learners, 'mean_seconds', z.m,
                                                              'share_at_cap_pct', z.cap_pct) order by z.n desc, z.question_id) from (
      select l.question_id, count(*) n, count(distinct l.learner_user_id) learners, round(avg(t.seconds), 2) m,
             round(100.0 * count(*) filter (where t.seconds = t.cap_seconds) / count(*), 2) cap_pct
        from quizbox_league.question_ttf t
        join quizbox_league.evidence_ledger l on l.id = t.ledger_id
        left join lateral (select x.integrity_status from quizbox_league.evidence_status_events x where x.ledger_id = l.id order by x.seq desc limit 1) st on true
       where t.measured = 'SERVER_GAP' and l.question_id is not null and coalesce(st.integrity_status, 'UNREVIEWED') <> 'EXCLUDED'
       group by l.question_id having count(distinct l.learner_user_id) >= p_min_learners
       order by count(*) desc, l.question_id limit p_limit) z), '[]'::jsonb)) into r;
  return r;
end $fn$;

revoke all on function quizbox_league.require_time_on(), quizbox_league.ttf_derive_attempt(uuid), quizbox_league.time_figures(uuid, date, date), quizbox_league.ttf_guard() from public, anon, authenticated;
revoke all on function public.league_ttf_backfill(boolean, integer), public.league_time_status(), public.league_time_for(uuid, date, date), public.league_question_time_stats(integer, integer) from public, anon, authenticated;
grant execute on function public.league_ttf_backfill(boolean, integer), public.league_time_status(), public.league_time_for(uuid, date, date), public.league_question_time_stats(integer, integer) to authenticated;


notify pgrst, 'reload schema';
