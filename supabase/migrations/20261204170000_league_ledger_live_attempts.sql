-- QuizBox Academic League, Phase 02 (slice D): the corrected attempt reader and the live writer for assignment, practice, sponsor and mock attempts (third part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- Two things, found by the submit-path study (docs/academic-league/ASSIGNMENT_SUBMIT_MAP.md, risk R-26):
--   1. THE READER IS CORRECTED. The slice B assignment reader joined only attempts that have an assignment, labelled every one of them ASSIGNMENT, took the available marks from the assignment's question list, and
--      read an answer held in selected_value as unanswered. quizbox_league.ledger_attempt_rows(attempt) replaces it: it keeps every submitted attempt, decides the source from what the attempt really is
--      (sponsor competition, mock exam, self practice, teacher or scheduled assignment), takes the marks from the question snapshot the attempt was graded against, and calls a question answered when it was graded.
--      quizbox_league.ledger_source_rows() now uses it, so the preview, the backfill and the reconcile of slice B all read the corrected facts. Their signatures do not change.
--   2. THE LIVE WRITER. One AFTER UPDATE OF status trigger on public.attempts writes the answers of an attempt to the evidence ledger when it becomes submitted, exactly as the backfill would.
-- This is the second change to an EXISTING table in the League programme (the first is the challenge trigger of slice C). No existing function, column, policy or grant changes: qb_submit_attempt and its
-- budget wrapper are NOT edited. The trigger fires after the answers are graded and the score is set (qb_submit_attempt sets the score first and the status in a second statement).
-- Ships OFF behind its OWN flag, flags.league_ledger_live_attempts (it also needs flags.league_evidence_ledger and flags.league_hierarchy). It is separate from flags.league_ledger_live (challenges) on purpose:
-- attempts carry far more traffic than challenges, so the owner can switch them on one after the other. With the flag off the trigger does nothing and a submission behaves exactly as before.
-- THE ONE RULE (as in slice C): A LEARNER'S SUBMISSION MUST NEVER FAIL OR SLOW DOWN BECAUSE OF THE LEDGER. The trigger only fires on the change to submitted; everything it does sits in one exception block; an error rolls
-- back the ledger rows of THAT attempt together and is logged in quizbox_league.ledger_live_failures (source ATTEMPT); a failure to log is swallowed too. A missed attempt shows as missing_from_ledger in
-- league_ledger_reconcile and is written by league_ledger_backfill_apply.
-- Decisions, on the defaults recommended in the register and NOT yet confirmed by the owner (OD-07, OD-14, R-21), unchanged from slice B except where said:
--   * source: SPONSOR when the assessment carries a competition snapshot; MOCK for a mock exam; PRACTICE for self practice; ASSIGNMENT for a teacher or scheduled assignment. An attempt that is none of these is
--     NOT written and is counted as UNCLASSIFIED in the preview (the reader never guesses).
--   * quality (a stored fact, not a ranking weight): sponsor COMPETITION; assignment in mode ASSESSMENT CONTROLLED, in mode PRACTICE SELF_PACED; self practice and mock SELF_PACED; a scheduled assignment (no assignment
--     row, its mode is not read) UNKNOWN. Independence is UNKNOWN for all of it.
--   * a question is evidence only when it was graded (is_correct is not null). Never graded and never answered is UNANSWERED; an answer present but not graded is NOT_GRADED; both are skipped and counted.
--   * marks available come from assessment_questions.marks_snapshot (what the attempt was graded against), then the assignment's list, then 1.
-- If the slice B backfill was ALREADY applied somewhere, its ASSIGNMENT rows for sponsor, mock and practice attempts sit under the wrong source. The preview reports them (rows_under_another_source) and the apply refuses
-- to run (LG_SOURCE_MISMATCH) until an administrator has dealt with them. Nothing has been applied on Preview or Production as this is written.
-- reconcile output changes shape: one object per source (ASSIGNMENT, PRACTICE, SPONSOR, MOCK, CHALLENGE, UNCLASSIFIED) with the same seven counts, plus attempts and challenge_attempts. No screen reads it yet.
-- Not built: any screen, any ranking, the other sources (INTERSCHOOL). Not applied anywhere.
-- Rollback: supabase/rollback/league_ledger_live_attempts.sql (drops the trigger, the new functions and the flag, and puts the slice B and C functions back; evidence already written stays in the ledger).
begin;

-- The reader assumes these columns. If a real database lacks one, stop here and say which, instead of installing a trigger that would only log failures.
do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('assessments','reference_type'), ('assessments','competition_snapshot_id'), ('assessment_questions','marks_snapshot'), ('assessment_questions','question_version_snapshot'),
                 ('attempts','assessment_id'), ('attempts','assignment_id'), ('attempts','allocation_id'), ('attempts','scheduled_assignment_id'), ('attempts','student_user_id'), ('attempts','status'),
                 ('responses','attempt_id'), ('responses','selected_answer'), ('responses','selected_value'), ('responses','is_correct'), ('responses','marks_awarded'), ('responses','response_seconds'), ('responses','answered_at'),
                 ('assignments','mode')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.ledger_live_failures') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204160000_league_ledger_live_challenge.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_ledger_live_attempts', 'false', 'Academic League: write assignment, practice, sponsor and mock answers to the evidence ledger when an attempt is submitted (needs flags.league_evidence_ledger)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- what an attempt says (read-only), one attempt or all
create or replace function quizbox_league.ledger_attempt_rows(p_attempt uuid default null)
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  with c as (
    select a.id as attempt_id, a.student_user_id as learner, a.assessment_id, a.assignment_id,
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
         'UNKNOWN'::text, c.quality::text,
         (case when c.src is null then 'UNCLASSIFIED'
               when r.is_correct is null and (nullif(btrim(coalesce(r.selected_answer, '')), '') is not null or (r.selected_value is not null and r.selected_value <> 'null'::jsonb)) then 'NOT_GRADED'
               when r.is_correct is null then 'UNANSWERED'
               when r.marks_awarded < 0 or r.marks_awarded > coalesce(aq.marks_snapshot, av.marks, 1) or (r.is_correct and r.marks_awarded = 0) then 'INCONSISTENT_MARKS' end)::text
    from c
    join public.responses r on r.attempt_id = c.attempt_id
    left join public.assessment_questions aq on aq.assessment_id = c.assessment_id and aq.question_id = r.question_id
    left join public.assignment_question_versions av on av.assignment_id = c.assignment_id and av.question_id = r.question_id
    left join public.question_versions qv on qv.question_id = r.question_id and qv.version_no = coalesce(aq.question_version_snapshot, av.question_version)
    left join public.questions q on q.id = r.question_id;
end $fn$;

-- The one definition of "what the source says" (slice B signature, unchanged): every attempt answer, corrected, and every challenge answer, as before.
create or replace function quizbox_league.ledger_source_rows()
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select * from quizbox_league.ledger_attempt_rows(null)
  union all
  select ca.user_id, 'CHALLENGE'::text, (ca.id::text || ':' || cr.question_id::text), ca.submitted_at,
         (case when cr.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         (case when cr.is_correct then 1 else 0 end)::numeric, 1::numeric,
         cq.source_question_id, null::uuid, q.curriculum_node_id, null::integer,
         'UNKNOWN'::text, 'COMPETITION'::text,
         (case when cr.chosen_index is null then 'UNANSWERED' end)::text
    from public.challenge_responses cr
    join public.challenge_attempts ca on ca.id = cr.attempt_id and ca.submitted_at is not null and not ca.expired
    join public.challenge_questions cq on cq.id = cr.question_id
    left join public.questions q on q.id = cq.source_question_id;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- preview (counts only)
create or replace function public.league_ledger_backfill_preview() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with s as (
    select x.*, (l.id is not null) as in_ledger,
           (x.source <> 'CHALLENGE' and l.id is null and exists (select 1 from quizbox_league.evidence_ledger o where o.source_ref = x.source_ref and o.source <> x.source)) as under_other_source,
           exists (select 1 from quizbox_league.learner_enrolments e where e.learner_user_id = x.learner_user_id
                    and e.valid_from <= (x.occurred_at at time zone 'UTC')::date and (x.occurred_at at time zone 'UTC')::date < coalesce(e.valid_to, 'infinity'::date)) as has_enrolment
      from quizbox_league.ledger_source_rows() x
      left join quizbox_league.evidence_ledger l on l.source = x.source and l.source_ref = x.source_ref
  ), per as (
    select source,
           count(*) as source_rows,
           count(*) filter (where in_ledger) as already_in_ledger,
           count(*) filter (where skip_reason is null and not in_ledger) as would_write,
           count(*) filter (where skip_reason is null and not in_ledger and has_enrolment) as would_have_snapshot,
           count(*) filter (where skip_reason is null and not in_ledger and question_version_id is not null) as would_have_question_version,
           count(*) filter (where skip_reason is null and not in_ledger and curriculum_node_id is not null) as would_have_node,
           count(*) filter (where skip_reason is null and not in_ledger and response_seconds is not null) as would_have_response_time,
           count(*) filter (where skip_reason = 'UNANSWERED' and not in_ledger) as skipped_unanswered,
           count(*) filter (where skip_reason = 'INCONSISTENT_MARKS' and not in_ledger) as skipped_inconsistent_marks,
           count(*) filter (where skip_reason = 'NOT_GRADED' and not in_ledger) as skipped_not_graded,
           count(*) filter (where skip_reason = 'UNCLASSIFIED') as skipped_unclassified,
           count(distinct learner_user_id) filter (where skip_reason is null and not in_ledger) as learners
      from s group by source
  ), q as (
    select source, jsonb_object_agg(evidence_quality, n) as by_quality from (select source, evidence_quality, count(*) n from s where skip_reason is null and not in_ledger group by 1, 2) z group by source
  )
  select jsonb_build_object(
    'sources', coalesce((select jsonb_object_agg(p.source, to_jsonb(p) - 'source' || jsonb_build_object('by_quality', coalesce(q.by_quality, '{}'::jsonb))) from per p left join q on q.source = p.source), '{}'::jsonb),
    'rows_under_another_source', (select count(*) from s where under_other_source and skip_reason is null),
    'challenge_attempts_not_counted', (select count(*) from public.challenge_attempts ca where ca.submitted_at is null or ca.expired),
    'assignment_attempts_not_submitted', (select count(*) from public.attempts a where a.status::text <> 'submitted')) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- apply (batched, confirmed)
create or replace function public.league_ledger_backfill_apply(p_confirm boolean default false, p_limit integer default 500) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare t record; n integer := 0; left_n integer;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not coalesce(p_confirm, false) then raise exception 'LG_CONFIRMATION_REQUIRED' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  -- A response already recorded under a different source (the slice B reader labelled sponsor, mock and practice attempts ASSIGNMENT) would be recorded a second time. Refuse rather than double count.
  if exists (select 1 from quizbox_league.ledger_source_rows() x
              where x.skip_reason is null and x.source <> 'CHALLENGE'
                and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = x.source and l.source_ref = x.source_ref)
                and exists (select 1 from quizbox_league.evidence_ledger o where o.source_ref = x.source_ref and o.source <> x.source)) then
    raise exception 'LG_SOURCE_MISMATCH' using errcode = '22023', detail = 'some answers are already in the ledger under another source; see rows_under_another_source in the preview';
  end if;
  for t in
    select x.* from quizbox_league.ledger_source_rows() x
     where x.skip_reason is null and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = x.source and l.source_ref = x.source_ref)
     order by x.occurred_at, x.source, x.source_ref limit p_limit
  loop
    perform quizbox_league.ledger_append(t.learner_user_id, t.source, t.source_ref, t.occurred_at, t.outcome, t.marks_awarded, t.marks_available, t.question_id, t.question_version_id,
                                         t.curriculum_node_id, t.response_seconds, t.independence, t.evidence_quality);
    n := n + 1;
  end loop;
  select count(*) into left_n from quizbox_league.ledger_source_rows() x
   where x.skip_reason is null and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = x.source and l.source_ref = x.source_ref);
  perform quizbox_core.audit('league.ledger_backfill_apply', 'league_evidence', null, jsonb_build_object('written', n, 'remaining', left_n, 'batch_limit', p_limit));
  return jsonb_build_object('written', n, 'remaining', left_n);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- reconcile (counts only)
-- One object per source with: source_rows, writable, skipped, skipped_by_reason, ledger_rows, missing_from_ledger, differs_from_source, ledger_without_source (as in slice B), plus
--   attempts.score_differs        submitted attempts whose recorded score is not the sum of their answers' marks
--   attempts.unrecorded_questions questions an attempt asked (from its assessment) that have no response row at all: informational, not evidence
--   challenge_attempts.score_differs  submitted challenge attempts whose score is not the number of correct answers
create or replace function public.league_ledger_reconcile() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with s as (select x.* from quizbox_league.ledger_source_rows() x),
  srcs as (select v.source from (values ('ASSIGNMENT'), ('PRACTICE'), ('SPONSOR'), ('MOCK'), ('CHALLENGE')) v(source) union select s.source from s),
  src as (
    select source, count(*) as source_rows, count(*) filter (where skip_reason is null) as writable, count(*) filter (where skip_reason is not null) as skipped,
           count(*) filter (where skip_reason is null and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = s.source and l.source_ref = s.source_ref)) as missing_from_ledger
      from s group by source
  ), why as (
    select source, jsonb_object_agg(skip_reason, n) as by_reason from (select source, skip_reason, count(*) n from s where skip_reason is not null group by 1, 2) z group by source
  ), led as (
    select l.source, count(*) as ledger_rows,
           count(*) filter (where not exists (select 1 from s where s.source = l.source and s.source_ref = l.source_ref)) as ledger_without_source,
           count(*) filter (where exists (select 1 from s where s.source = l.source and s.source_ref = l.source_ref
                                            and (s.outcome is distinct from l.outcome or s.marks_awarded is distinct from l.marks_awarded or s.marks_available is distinct from l.marks_available))) as differs_from_source
      from quizbox_league.evidence_ledger l where l.source in (select source from srcs) group by l.source
  ), att as (
    select count(*) filter (where a.score is not null and abs(a.score - coalesce(m.total, 0)) > 0.005) as score_differs,
           coalesce(sum(greatest(0, coalesce(aq.n, 0) - coalesce(m.n, 0))), 0) as unrecorded
      from public.attempts a
      left join (select attempt_id, sum(marks_awarded) as total, count(*) as n from public.responses group by attempt_id) m on m.attempt_id = a.id
      left join (select assessment_id, count(*) as n from public.assessment_questions group by assessment_id) aq on aq.assessment_id = a.assessment_id
     where a.status::text = 'submitted'
  ), chl as (
    select count(*) filter (where ca.score is not null and ca.score is distinct from coalesce(m.correct, 0)) as score_differs
      from public.challenge_attempts ca
      left join (select attempt_id, count(*) filter (where is_correct) as correct from public.challenge_responses group by attempt_id) m on m.attempt_id = ca.id
     where ca.submitted_at is not null and not ca.expired
  )
  select coalesce((select jsonb_object_agg(k.source, jsonb_build_object(
           'source_rows', coalesce(src.source_rows, 0), 'writable', coalesce(src.writable, 0), 'skipped', coalesce(src.skipped, 0), 'skipped_by_reason', coalesce(why.by_reason, '{}'::jsonb),
           'ledger_rows', coalesce(led.ledger_rows, 0), 'missing_from_ledger', coalesce(src.missing_from_ledger, 0), 'differs_from_source', coalesce(led.differs_from_source, 0),
           'ledger_without_source', coalesce(led.ledger_without_source, 0)))
         from srcs k left join src on src.source = k.source left join why on why.source = k.source left join led on led.source = k.source), '{}'::jsonb)
         || jsonb_build_object('attempts', jsonb_build_object('score_differs', (select score_differs from att), 'unrecorded_questions', (select unrecorded from att)),
                               'challenge_attempts', jsonb_build_object('score_differs', (select score_differs from chl))) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the live trigger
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
  return null;
end $fn$;

drop trigger if exists attempt_ledger on public.attempts;
create trigger attempt_ledger after update of status on public.attempts
  for each row when (old.status::text is distinct from 'submitted' and new.status::text = 'submitted') execute function quizbox_league.ledger_attempt_live();

-- The administrator's status (slice C) now reports both live writers and the failures by source.
create or replace function public.league_ledger_live_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'live_enabled', coalesce(quizbox_core.flag('flags.league_ledger_live'), false),
    'attempts_live_enabled', coalesce(quizbox_core.flag('flags.league_ledger_live_attempts'), false),
    'failures_total', (select count(*) from quizbox_league.ledger_live_failures),
    'failures_last_7_days', (select count(*) from quizbox_league.ledger_live_failures f where f.created_at > now() - interval '7 days'),
    'failures_by_source', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from quizbox_league.ledger_live_failures group by source) z), '{}'::jsonb),
    'last_failure_at', (select max(created_at) from quizbox_league.ledger_live_failures),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('source', x.source, 'source_ref', x.source_ref, 'sqlstate', x.sqlstate, 'message', x.message, 'at', x.created_at) order by x.id desc)
                          from (select * from quizbox_league.ledger_live_failures order by id desc limit 20) x), '[]'::jsonb)) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.ledger_attempt_rows(uuid), quizbox_league.ledger_attempt_live() from public, anon, authenticated;
revoke all on function quizbox_league.ledger_source_rows(), public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile(), public.league_ledger_live_status() from public, anon, authenticated;
grant execute on function public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile(), public.league_ledger_live_status() to authenticated;

commit;
notify pgrst, 'reload schema';
