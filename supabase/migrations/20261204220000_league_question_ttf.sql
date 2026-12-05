-- QuizBox Academic League, Phase 03 (slice G1): the time a learner took on each question, measured by the SERVER (part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; formula 5A.4 of PHASE_03_SCOPE.md, confirmed by the owner on 2026-12-05).
-- Adds, with NO change to any existing table, policy or grant and NO new trigger:
--   * quizbox_league.question_ttf              one row per ledger row of an attempt: the seconds, how they were measured, the unclamped gap, the browser's own figure (kept for comparison only), the bounds that were applied. Private; append-only;
--   * quizbox_league.ttf_derive_attempt(attempt)   works the seconds out for one submitted attempt from the ledger rows' answer times (idempotent);
--   * public.league_ttf_backfill(confirm, limit)   administrator: derives the times of attempts that are already in the ledger, in batches, after a preview;
--   * public.league_time_status()              administrator: counts by how the time was measured, failures, server against browser means;
--   * public.league_time_for(learner, from, to)    the caller's own time figures (or a consented guardian's, or an administrator's): overall, per subject, per topic, with a disclosure;
--   * public.league_question_time_stats(min_learners, limit)   administrator: mean time per question across learners (the item-statistics foundation of plan 8.4; NOT a calibration);
--   * a replacement of quizbox_league.ledger_attempt_live() (the slice D live writer) that, after the ledger rows are written, derives the times in a SEPARATE exception block, so a failure here can never undo or block a ledger row or a submission.
-- Ships OFF behind its own flag, flags.league_time_to_finish. Flag off: nothing is derived and the readers refuse with QB_FEATURE_DISABLED. The live writer is unchanged in what it writes to the ledger.
-- THE RULE (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.6):
--   * The browser's timer (responses.response_seconds) is NOT trusted: a browser's own figure cannot decide a rank. The time of a question is the gap between its answer and the previous answer of the same attempt, both stamped by the
--     database clock (responses.answered_at is now() at every save), the first answer measured from the attempt's start:
--         ttf_i = clamp( round( answered_at_i - answered_at_(i-1) ) , floor 1 s , cap 300 s )         (the first answer: from attempts.started_at)
--     Illustration: started 10:00:00, answers at 10:00:09, 10:00:24 and 10:06:24 give gaps 9, 15 and 360, stored as 9, 15 and 300 (the raw 360 is kept); mean = (9 + 15 + 300) / 3 = 108 s.
--   * An UNANSWERED row has no time (measured NONE, seconds null): it is left out of every mean and still scores 0. A first answer of an attempt with no start time is also NONE.
--   * Answers are ordered by their stamp (ties by source reference). A changed answer takes a new stamp, so it moves to the end and the gaps around it change: this is stated, not hidden. Slice F labels such answers ASSISTED.
--   * A gap includes time away from the screen and, in practice, the time spent reading feedback. The cap bounds the damage of a long pause, not of a very fast guess. Time never changes a score; only the ranking tie-break (slice L) will use it.
--   * Only attempts are covered (practice, assignment, mock, sponsor). Challenge answers carry no per-answer stamp in the ledger path and have no time here.
--   * Rows whose integrity status is EXCLUDED are left out of the figures (the same rule as the descriptive metrics); excluded rows still have a stored time.
-- Rollback: supabase/rollback/league_question_ttf.sql (restores the slice D live writer, drops the objects and the flag; the times are derived data and can be derived again by the backfill).
begin;

do $chk$
begin
  if to_regclass('quizbox_league.evidence_with_attempt') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204200000_league_ledger_unanswered.sql first'; end if;
  if to_regprocedure('quizbox_league.ledger_attempt_live()') is null or to_regclass('quizbox_league.ledger_live_failures') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204170000_league_ledger_live_attempts.sql first'; end if;
  if to_regclass('public.curriculum_nodes') is null then raise exception 'LG_SOURCE_SHAPE: public.curriculum_nodes is missing'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'attempts' and column_name = 'started_at') then raise exception 'LG_SOURCE_SHAPE: public.attempts.started_at is missing'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_time_to_finish', 'false', 'Academic League: server-measured time to finish each question of an attempt (derived at submission, never trusted from the browser)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_time_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_ledger_on();
  if not coalesce(quizbox_core.flag('flags.league_time_to_finish'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the table
-- One row per ledger row that belongs to an attempt. seconds is the clamped gap (measured SERVER_GAP) or null (measured NONE). raw_gap_seconds is the unclamped gap. client_seconds is the browser's figure, for comparison only.
-- floor_seconds and cap_seconds record the bounds that produced the row, so a later approved policy can tell old rows from new. A row never changes: it can only go together with its ledger row.
create table if not exists quizbox_league.question_ttf (
  ledger_id uuid primary key references quizbox_league.evidence_ledger(id) on delete cascade,
  attempt_id uuid not null,
  measured text not null check (measured in ('SERVER_GAP', 'NONE')),
  seconds integer,
  raw_gap_seconds integer,
  client_seconds integer,
  floor_seconds integer not null default 1,
  cap_seconds integer not null default 300,
  derived_at timestamptz not null default now(),
  constraint question_ttf_shape check ((measured = 'SERVER_GAP' and seconds is not null and seconds between floor_seconds and cap_seconds and raw_gap_seconds is not null)
                                    or (measured = 'NONE' and seconds is null))
);
create index if not exists question_ttf_attempt_idx on quizbox_league.question_ttf(attempt_id);
alter table quizbox_league.question_ttf enable row level security;
revoke all on quizbox_league.question_ttf from public, anon, authenticated;

create or replace function quizbox_league.ttf_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from quizbox_league.evidence_ledger l where l.id = old.ledger_id) then raise exception 'LG_TTF_IMMUTABLE' using errcode = '55000'; end if;
    return old;
  end if;
  raise exception 'LG_TTF_IMMUTABLE' using errcode = '55000';
end $fn$;
drop trigger if exists question_ttf_guard on quizbox_league.question_ttf;
create trigger question_ttf_guard before update or delete on quizbox_league.question_ttf for each row execute function quizbox_league.ttf_guard();

-- ---------------------------------------------------------------------------------------------------------------------------------- derivation
-- Works out and stores the times of one attempt's ledger rows that have none yet. Returns the number of rows written. Safe to call again: a stored row is never changed.
create or replace function quizbox_league.ttf_derive_attempt(p_attempt uuid) returns integer language plpgsql security definer set search_path = '' as $fn$
declare n integer; v_start timestamptz; v_floor constant integer := 1; v_cap constant integer := 300;
begin
  select a.started_at into v_start from public.attempts a where a.id = p_attempt;
  with led as (
    select l.id as ledger_id, l.outcome, l.occurred_at, l.source_ref, l.response_seconds
      from quizbox_league.evidence_with_attempt w
      join quizbox_league.evidence_ledger l on l.id = w.ledger_id
     where w.attempt_id = p_attempt
  ), ans as (
    select x.ledger_id, round(extract(epoch from (x.occurred_at - coalesce(lag(x.occurred_at) over (order by x.occurred_at, x.source_ref), v_start))))::integer as raw
      from led x where x.outcome <> 'UNANSWERED'
  )
  insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds, client_seconds, floor_seconds, cap_seconds)
  select l.ledger_id, p_attempt, (case when a.raw is null then 'NONE' else 'SERVER_GAP' end),
         (case when a.raw is null then null else least(greatest(a.raw, v_floor), v_cap) end), a.raw, l.response_seconds, v_floor, v_cap
    from led l left join ans a on a.ledger_id = l.ledger_id
  on conflict (ledger_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the live writer (slice D) with the derivation added in its own block
create or replace function quizbox_league.ledger_attempt_live() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare t record;
begin
  begin
    if coalesce(quizbox_core.flag('flags.league_ledger_live_attempts'), false) and quizbox_league.ledger_enabled() then
      for t in select x.* from quizbox_league.ledger_attempt_rows(new.id) x where x.skip_reason is null order by x.source_ref loop
        perform quizbox_league.ledger_append(t.learner_user_id, t.source, t.source_ref, t.occurred_at, t.outcome, t.marks_awarded, t.marks_available, t.question_id, t.question_version_id,
                                             t.curriculum_node_id, t.response_seconds, t.independence, t.evidence_quality);
      end loop;
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('ATTEMPT', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  -- The times of the answers, in a block of their own: whatever happens here, the ledger rows above and the submission stand.
  begin
    if coalesce(quizbox_core.flag('flags.league_time_to_finish'), false) and quizbox_league.ledger_enabled() then
      perform quizbox_league.ttf_derive_attempt(new.id);
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('TTF', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return null;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator: backfill and status
-- Attempts that have ledger rows without a stored time. Preview (the default) counts; confirm = true derives up to p_limit attempts (1 to 1000) and says how many remain.
create or replace function public.league_ttf_backfill(p_confirm boolean default false, p_limit integer default 200) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare r jsonb; a uuid; done integer := 0; written integer := 0; w integer;
begin
  perform quizbox_league.require_time_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if coalesce(p_confirm, false) then
    for a in select z.attempt_id from (select distinct w2.attempt_id from quizbox_league.evidence_with_attempt w2
                                        where w2.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w2.ledger_id)) z
             order by z.attempt_id limit p_limit loop
      w := quizbox_league.ttf_derive_attempt(a); written := written + w; done := done + 1;
    end loop;
  end if;
  select jsonb_build_object('applied', coalesce(p_confirm, false), 'attempts_done', done, 'rows_written', written,
           'attempts_pending', (select count(distinct w3.attempt_id) from quizbox_league.evidence_with_attempt w3 where w3.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w3.ledger_id)),
           'rows_pending', (select count(*) from quizbox_league.evidence_with_attempt w4 where w4.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w4.ledger_id))) into r;
  return r;
end $fn$;

-- Counts by how the time was measured, the seconds at the floor and at the cap, the server mean against the browser's mean (comparison only), and the derivation failures. No learner is named.
create or replace function public.league_time_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_time_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'enabled_for_live', coalesce(quizbox_core.flag('flags.league_time_to_finish'), false),
    'rows', (select count(*) from quizbox_league.question_ttf),
    'by_measure', coalesce((select jsonb_object_agg(measured, n) from (select measured, count(*) n from quizbox_league.question_ttf group by 1) z), '{}'::jsonb),
    'at_floor', (select count(*) from quizbox_league.question_ttf where measured = 'SERVER_GAP' and seconds = floor_seconds),
    'at_cap', (select count(*) from quizbox_league.question_ttf where measured = 'SERVER_GAP' and seconds = cap_seconds),
    'server_mean_seconds', (select round(avg(seconds), 2) from quizbox_league.question_ttf where measured = 'SERVER_GAP'),
    'browser_mean_seconds', (select round(avg(client_seconds), 2) from quizbox_league.question_ttf where measured = 'SERVER_GAP'),
    'answered_rows_without_time', (select count(*) from quizbox_league.evidence_with_attempt w join quizbox_league.evidence_ledger l on l.id = w.ledger_id
                                    where w.attempt_id is not null and l.outcome <> 'UNANSWERED' and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = l.id and t.measured = 'SERVER_GAP')),
    'failures_total', (select count(*) from quizbox_league.ledger_live_failures where source = 'TTF'),
    'last_failure_at', (select max(created_at) from quizbox_league.ledger_live_failures where source = 'TTF')) into r;
  return r;
end $fn$;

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

commit;
notify pgrst, 'reload schema';
