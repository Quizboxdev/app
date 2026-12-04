-- Rollback of 20261204190000_league_response_revisions.sql (Academic League, Phase 02, slice F).
-- Drops the two triggers, the capture and revision tables, the report and the flag, and puts the slice D version of ledger_attempt_rows back (independence UNKNOWN for every row).
-- Evidence already in the ledger is NOT touched: rows written with INDEPENDENT or ASSISTED keep their label. The ledger is append-only on purpose.
-- Run this BEFORE the rollback of slice D, never after it (it needs the slice D reader's tables).
begin;
drop trigger if exists response_revision on public.responses;
drop trigger if exists revision_capture_set on public.platform_settings;
drop trigger if exists revision_capture_del on public.platform_settings;
drop function if exists public.league_revision_report();
drop function if exists quizbox_league.response_revision_live();
drop function if exists quizbox_league.revision_capture_track();
drop table if exists quizbox_league.response_revisions;
drop table if exists quizbox_league.revision_capture_windows;
delete from public.platform_settings where key = 'flags.league_response_revisions' and scope_type = 'global';
delete from quizbox_league.ledger_live_failures where source = 'REVISION';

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

commit;
notify pgrst, 'reload schema';
