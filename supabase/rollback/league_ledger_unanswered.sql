-- Rollback of 20261204200000_league_ledger_unanswered.sql (Academic League, Phase 03 prerequisite, slice G0).
-- Puts the slice F attempt reader, the slice C challenge reader (one attempt at a time), the slice B source reader and the slice D preview back, and drops the view.
-- Unanswered rows ALREADY in the ledger stay (it is append-only on purpose); after this rollback the readers skip them again, so reconcile will show them as ledger_without_source.
-- Run it BEFORE the rollback of slice F, never after.
begin;
drop view if exists quizbox_league.evidence_with_attempt;
drop function if exists quizbox_league.ledger_source_rows();
drop function if exists quizbox_league.ledger_challenge_rows(uuid);
drop function if exists quizbox_league.ledger_attempt_rows(uuid);

create or replace function quizbox_league.ledger_challenge_rows(p_attempt uuid)
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select ca.user_id, 'CHALLENGE'::text, (ca.id::text || ':' || cr.question_id::text), ca.submitted_at,
         (case when cr.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         (case when cr.is_correct then 1 else 0 end)::numeric, 1::numeric,
         cq.source_question_id, null::uuid, q.curriculum_node_id, null::integer,
         'UNKNOWN'::text, 'COMPETITION'::text,
         (case when cr.chosen_index is null then 'UNANSWERED' end)::text
    from public.challenge_responses cr
    join public.challenge_attempts ca on ca.id = cr.attempt_id and ca.id = p_attempt and ca.submitted_at is not null and not ca.expired
    join public.challenge_questions cq on cq.id = cr.question_id
    left join public.questions q on q.id = cq.source_question_id;
end $fn$;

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

revoke all on function quizbox_league.ledger_attempt_rows(uuid), quizbox_league.ledger_challenge_rows(uuid), quizbox_league.ledger_source_rows() from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
