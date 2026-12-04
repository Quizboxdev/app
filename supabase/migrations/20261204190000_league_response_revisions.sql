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
begin;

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
create trigger response_revision after update of selected_answer, selected_value on public.responses
  for each row when (old.is_correct is not null and (old.selected_answer, old.selected_value) is distinct from (new.selected_answer, new.selected_value))
  execute function quizbox_league.response_revision_live();

-- ---------------------------------------------------------------------------------------------------------------------------------- the capture windows (administrator path: fails loudly, on purpose)
-- It reads the flag the same way the capture does, after the change, so the two cannot disagree. If it failed quietly a window could stay open while the capture is off, and answers would be called INDEPENDENT wrongly:
-- so an error here stops the change to the flag instead.
create or replace function quizbox_league.revision_capture_track() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if coalesce(quizbox_core.flag('flags.league_response_revisions'), false) then
    if not exists (select 1 from quizbox_league.revision_capture_windows where ended_at is null) then
      insert into quizbox_league.revision_capture_windows(started_at) values (now());
    end if;
  else
    update quizbox_league.revision_capture_windows set ended_at = now() where ended_at is null;
  end if;
  return null;
end $fn$;

drop trigger if exists revision_capture_set on public.platform_settings;
create trigger revision_capture_set after insert or update on public.platform_settings
  for each row when (new.key = 'flags.league_response_revisions') execute function quizbox_league.revision_capture_track();
drop trigger if exists revision_capture_del on public.platform_settings;
create trigger revision_capture_del after delete on public.platform_settings
  for each row when (old.key = 'flags.league_response_revisions') execute function quizbox_league.revision_capture_track();

-- ---------------------------------------------------------------------------------------------------------------------------------- the reader, with independence (slice D definition; only the independence column and the submitted_at it needs change)
create or replace function quizbox_league.ledger_attempt_rows(p_attempt uuid default null)
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  with c as (
    select a.id as attempt_id, a.student_user_id as learner, a.assessment_id, a.assignment_id, a.submitted_at as submitted_at,
           (case when s.competition_snapshot_id is not null then 'SPONSOR'
                 when s.reference_type = 'MOCK_EXAM' then 'MOCK'
                 when s.reference_type = 'SELF_PRACTICE' then 'PRACTICE'
                 when a.assignment_id is not null or a.allocation_id is not null or a.scheduled_assignment_id is not null or s.reference_type in ('ASSIGNMENT', 'SCHEDULED_ASSIGNMENT') then 'ASSIGNMENT' end) as src,
           (case when s.competition_snapshot_id is not null then 'COMPETITION'
                 when s.reference_type in ('MOCK_EXAM', 'SELF_PRACTICE') then 'SELF_PACED'
                 when a.assignment_id is not null then (case when upper(coalesce(g.mode, 'ASSESSMENT')) = 'PRACTICE' then 'SELF_PACED' else 'CONTROLLED' end)
                 else 'UNKNOWN' end) as quality
      from public.attempts a
      left join public.assessments s on s.id = a.assessment_id
      left join public.assignments g on g.id = a.assignment_id
     where a.status::text = 'submitted' and (p_attempt is null or a.id = p_attempt)
  )
  select c.learner, coalesce(c.src, 'UNCLASSIFIED')::text, r.id::text, r.answered_at,
         (case when r.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         r.marks_awarded::numeric, coalesce(aq.marks_snapshot, av.marks, 1)::numeric,
         r.question_id, qv.id, q.curriculum_node_id, nullif(r.response_seconds, 0)::integer,
         (case when rv.response_id is not null then 'ASSISTED'
               when exists (select 1 from quizbox_league.ledger_live_failures f where f.source = 'REVISION' and f.source_ref = r.id::text) then 'UNKNOWN'
               when exists (select 1 from quizbox_league.revision_capture_windows w where w.started_at <= r.answered_at and (w.ended_at is null or w.ended_at >= c.submitted_at)) then 'INDEPENDENT'
               else 'UNKNOWN' end)::text,
         c.quality::text,
         (case when c.src is null then 'UNCLASSIFIED'
               when r.is_correct is null and (nullif(btrim(coalesce(r.selected_answer, '')), '') is not null or (r.selected_value is not null and r.selected_value <> 'null'::jsonb)) then 'NOT_GRADED'
               when r.is_correct is null then 'UNANSWERED'
               when r.marks_awarded < 0 or r.marks_awarded > coalesce(aq.marks_snapshot, av.marks, 1) or (r.is_correct and r.marks_awarded = 0) then 'INCONSISTENT_MARKS' end)::text
    from c
    join public.responses r on r.attempt_id = c.attempt_id
    left join quizbox_league.response_revisions rv on rv.response_id = r.id
    left join public.assessment_questions aq on aq.assessment_id = c.assessment_id and aq.question_id = r.question_id
    left join public.assignment_question_versions av on av.assignment_id = c.assignment_id and av.question_id = r.question_id
    left join public.question_versions qv on qv.question_id = r.question_id and qv.version_no = coalesce(aq.question_version_snapshot, av.question_version)
    left join public.questions q on q.id = r.question_id;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the report (counts only)
--   capture.on_now / windows / failures   is the capture on, how many windows so far, how many recording failures
--   responses_revised                     answers changed after grading, and revisions (all changes), and by how many learners
--   first_right_then_changed / first_wrong_then_changed   the first graded answer was right / wrong
--   attempts_with_revisions               attempts that hold at least one revised answer
--   ledger_labels                         ledger rows per independence label, and by source
create or replace function public.league_revision_report() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'capture', jsonb_build_object('on_now', coalesce(quizbox_core.flag('flags.league_response_revisions'), false),
                                  'windows', (select count(*) from quizbox_league.revision_capture_windows),
                                  'first_started_at', (select min(started_at) from quizbox_league.revision_capture_windows),
                                  'failures', (select count(*) from quizbox_league.ledger_live_failures where source = 'REVISION')),
    'revised', jsonb_build_object('responses_revised', (select count(*) from quizbox_league.response_revisions),
                                  'revisions', (select coalesce(sum(revisions), 0) from quizbox_league.response_revisions),
                                  'max_revisions_one_answer', (select coalesce(max(revisions), 0) from quizbox_league.response_revisions),
                                  'first_right_then_changed', (select count(*) from quizbox_league.response_revisions where first_is_correct is true),
                                  'first_wrong_then_changed', (select count(*) from quizbox_league.response_revisions where first_is_correct is false),
                                  'attempts_with_revisions', (select count(distinct attempt_id) from quizbox_league.response_revisions)),
    'ledger_labels', jsonb_build_object(
        'all', coalesce((select jsonb_object_agg(independence, n) from (select independence, count(*) n from quizbox_league.evidence_ledger group by 1) z), '{}'::jsonb),
        'by_source', coalesce((select jsonb_object_agg(source, m) from (select source, jsonb_object_agg(independence, n) as m from (select source, independence, count(*) n from quizbox_league.evidence_ledger group by 1, 2) y group by source) z), '{}'::jsonb))
  ) into r;
  return r;
end $fn$;

revoke all on function public.league_revision_report() from public, anon, authenticated;
grant execute on function public.league_revision_report() to authenticated;

commit;
notify pgrst, 'reload schema';
