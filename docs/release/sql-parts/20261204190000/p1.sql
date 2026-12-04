-- QuizBox Academic League, Phase 02 (slice F): independence of an answer, recorded at the source (sixth part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- The ledger has a column "independence" (INDEPENDENT, ASSISTED, UNKNOWN) and every row so far says UNKNOWN: nothing in the existing data tells it. What the code of the live submit and practice path shows (read, not run):
--   * there is NO hint request. A question's hint is returned only AFTER the answer, with the correct answer and the explanation, by qb_save_practice_response (20261002140000, 20261002170000), and shown only on a wrong answer;
--     learning_events.hint_used and attempt_number are written as the constants false and 1 (20261002170000, qb_complete_attempt), so they carry no signal;
--   * so the first answer to a question is independent of any help the platform gives, and the one way an answer can be assisted is to answer AGAIN after the feedback was shown. The database allows it:
--     qb_save_response upserts on (attempt_id, question_id), puts the new answer in place and resets is_correct to null, whatever the old answer was. After that nothing says the first answer ever existed.
-- This migration records exactly that, with NO change to any existing function, column, policy or grant:
--   * quizbox_league.response_revisions   one row per response whose ANSWER WAS CHANGED AFTER IT HAD BEEN GRADED: how many times, and whether the first graded answer was right. A learner who changes nothing leaves no row,
--     so the normal path writes nothing and costs nothing.
--   * a trigger on public.responses (AFTER UPDATE, WHEN the old row was graded and the answer differs) that writes it. Ships OFF behind its own flag, flags.league_response_revisions. The ledger's rule applies: a learner's
--     answer must never fail or slow down because of it. The body sits in one exception block, a failure is logged in quizbox_league.ledger_live_failures (source REVISION) and swallowed.
--   * quizbox_league.revision_capture_windows   when the capture was ON. A trigger on platform_settings opens a window when the flag turns on and closes it when it turns off or the row is deleted. Without it a
--     missing revision row would not mean "no revision": it could mean "the capture was off". An answer is called INDEPENDENT only if the capture was on from the moment it was answered until the attempt was submitted.
--   * quizbox_league.ledger_attempt_rows() (slice D) now fills independence: ASSISTED when a revision row exists; UNKNOWN when the capture failed for that response or was not on for the whole span; otherwise INDEPENDENT.
--     Challenge answers stay UNKNOWN (no re-answer exists there). Same signature, so the preview, the backfill, the reconcile and the live writers of slices B to D pick it up with no other change.
--   * public.league_revision_report()   administrators: counts only. How many answers were changed after feedback, how many times, how many were right at first and wrong after, how many ledger rows would carry each label.
-- It does not change what an answer is worth. Whether assisted evidence counts, counts less or is left out is a scoring-policy decision for Phase 03 (migration M5) and the owner.
-- Limits, stated plainly:
--   * evidence written to the ledger BEFORE this migration (or while the capture was off) keeps UNKNOWN; the ledger is append-only and a repeat with different facts is refused (LG_LEDGER_CONFLICT). Apply this and switch the
--     capture on BEFORE the live writers, and the backfill's own report will show how many rows stay UNKNOWN;
--   * only a change of the answer after grading is seen. Seeing the correct answer and then giving the SAME answer is not help, and help outside the platform cannot be seen at all;
--   * a failure to record and a failure to log that failure together leave an answer labelled INDEPENDENT. Failures are counted in league_ledger_live_status() (source REVISION); check it is zero before relying on the label;
--   * whether the learner screen lets a learner re-answer after "Check answer" has only been read, not run. The database accepts it either way, and the capture sits in the database.
-- Not applied anywhere as this is written. Rollback: supabase/rollback/league_response_revisions.sql (drops the triggers, the tables, the report and the flag, and puts the slice D reader back; the ledger is not touched).


do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('responses','id'), ('responses','attempt_id'), ('responses','question_id'), ('responses','selected_answer'), ('responses','selected_value'), ('responses','is_correct'),
                 ('attempts','submitted_at'), ('platform_settings','key'), ('platform_settings','scope_type'), ('platform_settings','value')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.ledger_live_failures') is null or to_regprocedure('quizbox_league.ledger_attempt_rows(uuid)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261204170000_league_ledger_live_attempts.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_response_revisions', 'false', 'Academic League: record when a learner changes an answer after it was graded, so ledger evidence can be labelled independent or assisted')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- the two private tables
create table if not exists quizbox_league.response_revisions (
  response_id uuid primary key,
  attempt_id uuid not null,
  question_id uuid,
  first_is_correct boolean,          -- the outcome of the first graded answer, before it was changed (null if it had no outcome)
  revisions integer not null check (revisions >= 1),
  first_revised_at timestamptz not null default now(),
  last_revised_at timestamptz not null default now()
);
create index if not exists response_revisions_attempt on quizbox_league.response_revisions(attempt_id);
alter table quizbox_league.response_revisions enable row level security;
revoke all on quizbox_league.response_revisions from public, anon, authenticated;

create table if not exists quizbox_league.revision_capture_windows (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at)
);
create unique index if not exists revision_capture_one_open on quizbox_league.revision_capture_windows ((ended_at is null)) where ended_at is null;
alter table quizbox_league.revision_capture_windows enable row level security;
revoke all on quizbox_league.revision_capture_windows from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------- the capture (learner path: never fails, never slows)
create or replace function quizbox_league.response_revision_live() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  begin
    if coalesce(quizbox_core.flag('flags.league_response_revisions'), false) then
      insert into quizbox_league.response_revisions(response_id, attempt_id, question_id, first_is_correct, revisions, first_revised_at, last_revised_at)
      values (new.id, new.attempt_id, new.question_id, old.is_correct, 1, now(), now())
      on conflict (response_id) do update set revisions = quizbox_league.response_revisions.revisions + 1, last_revised_at = now();
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('REVISION', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return null;
end $fn$;

drop trigger if exists response_revision on public.responses;
