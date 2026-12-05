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
