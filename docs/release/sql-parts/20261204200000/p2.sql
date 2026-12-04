-- ---------------------------------------------------------------------------------------------------------------------------------- attempt answers, now including what was not answered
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
  ), blank as (
    select r.id as response_id,
           (r.is_correct is null and nullif(btrim(coalesce(r.selected_answer, '')), '') is null and (r.selected_value is null or r.selected_value = 'null'::jsonb)) as is_blank
      from public.responses r join c on r.attempt_id = c.attempt_id
  )
  select c.learner, coalesce(c.src, 'UNCLASSIFIED')::text, r.id::text, coalesce(r.answered_at, c.submitted_at),
         (case when bl.is_blank then 'UNANSWERED' when r.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         (case when bl.is_blank then 0 else r.marks_awarded end)::numeric, coalesce(aq.marks_snapshot, av.marks, 1)::numeric,
         r.question_id, qv.id, q.curriculum_node_id, nullif(r.response_seconds, 0)::integer,
         (case when r.is_correct is null then 'UNKNOWN'
               when rv.response_id is not null then 'ASSISTED'
               when exists (select 1 from quizbox_league.ledger_live_failures f where f.source = 'REVISION' and f.source_ref = r.id::text) then 'UNKNOWN'
               when exists (select 1 from quizbox_league.revision_capture_windows w where w.started_at <= r.answered_at and (w.ended_at is null or w.ended_at >= c.submitted_at)) then 'INDEPENDENT'
               else 'UNKNOWN' end)::text,
         c.quality::text,
         (case when c.src is null then 'UNCLASSIFIED'
               when r.is_correct is null and not bl.is_blank then 'NOT_GRADED'
               when coalesce(r.answered_at, c.submitted_at) is null then 'NO_TIME'
               when r.is_correct is not null and (r.marks_awarded < 0 or r.marks_awarded > coalesce(aq.marks_snapshot, av.marks, 1) or (r.is_correct and r.marks_awarded = 0)) then 'INCONSISTENT_MARKS' end)::text
    from c
    join public.responses r on r.attempt_id = c.attempt_id
    join blank bl on bl.response_id = r.id
    left join quizbox_league.response_revisions rv on rv.response_id = r.id
    left join public.assessment_questions aq on aq.assessment_id = c.assessment_id and aq.question_id = r.question_id
    left join public.assignment_question_versions av on av.assignment_id = c.assignment_id and av.question_id = r.question_id
    left join public.question_versions qv on qv.question_id = r.question_id and qv.version_no = coalesce(aq.question_version_snapshot, av.question_version)
    left join public.questions q on q.id = r.question_id
  union all
  -- the questions of the attempt that have no response row at all
  select c.learner, coalesce(c.src, 'UNCLASSIFIED')::text, (c.attempt_id::text || ':' || z.question_id::text), c.submitted_at, 'UNANSWERED'::text,
         0::numeric, coalesce(z.marks_snapshot, av.marks, 1)::numeric,
         z.question_id, qv.id, q.curriculum_node_id, null::integer, 'UNKNOWN'::text, c.quality::text,
         (case when c.src is null then 'UNCLASSIFIED' when c.submitted_at is null then 'NO_TIME' end)::text
    from c
    cross join lateral (select distinct on (aq.question_id) aq.question_id, aq.marks_snapshot, aq.question_version_snapshot
                          from public.assessment_questions aq where aq.assessment_id = c.assessment_id order by aq.question_id) z
    left join public.assignment_question_versions av on av.assignment_id = c.assignment_id and av.question_id = z.question_id
    left join public.question_versions qv on qv.question_id = z.question_id and qv.version_no = coalesce(z.question_version_snapshot, av.question_version)
    left join public.questions q on q.id = z.question_id
   where not exists (select 1 from public.responses r where r.attempt_id = c.attempt_id and r.question_id = z.question_id);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- challenge answers, now including a question with no chosen option; one definition for the live writer and the backfill
create or replace function quizbox_league.ledger_challenge_rows(p_attempt uuid default null)
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select ca.user_id, 'CHALLENGE'::text, (ca.id::text || ':' || cr.question_id::text), ca.submitted_at,
         (case when cr.chosen_index is null then 'UNANSWERED' when cr.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         (case when cr.chosen_index is not null and cr.is_correct then 1 else 0 end)::numeric, 1::numeric,
         cq.source_question_id, null::uuid, q.curriculum_node_id, null::integer,
         'UNKNOWN'::text, 'COMPETITION'::text,
         null::text
    from public.challenge_responses cr
    join public.challenge_attempts ca on ca.id = cr.attempt_id and (p_attempt is null or ca.id = p_attempt) and ca.submitted_at is not null and not ca.expired
    join public.challenge_questions cq on cq.id = cr.question_id
    left join public.questions q on q.id = cq.source_question_id;
end $fn$;

create or replace function quizbox_league.ledger_source_rows()
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select * from quizbox_league.ledger_attempt_rows(null)
  union all
  select * from quizbox_league.ledger_challenge_rows(null);
end $fn$;
