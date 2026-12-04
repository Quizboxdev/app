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
