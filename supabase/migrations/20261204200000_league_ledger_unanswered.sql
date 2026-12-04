-- QuizBox Academic League, Phase 03 prerequisite (slice G0): a question nobody answered is evidence of 0 (seventh part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- Owner decision OD-17 (2026-12-04): an unanswered question is graded 0. Plan 8.2 requires unanswered required questions to follow a published rule, and a score must not rise because hard questions were skipped.
-- Until now every ledger reader SKIPPED unanswered questions and only counted them (slices B and D), so the ledger could not give the denominator a mastery score needs. This migration changes that, with NO change to
-- any table, trigger, policy or grant of the live app:
--   * quizbox_league.ledger_attempt_rows() (slices D and F) now also emits, for every SUBMITTED attempt, (a) an answer row that was saved blank as outcome UNANSWERED, 0 marks, and (b) every question of the attempt's
--     assessment that has NO response row at all, as outcome UNANSWERED, 0 marks of the marks it was worth (assessment_questions.marks_snapshot, else the assignment list, else 1), reference '<attempt id>:<question id>'.
--     All sources and qualities, practice included: an attempt is graded on all of its questions, and the evidence-quality label (SELF_PACED and so on) stays on the row, so a policy can still leave practice out.
--     The time of such a row is the time the attempt was submitted; an attempt with no submit time is skipped as NO_TIME. A question the learner never reached is treated as unanswered, as the attempt's own score does.
--   * quizbox_league.ledger_challenge_rows() (slice C) now takes no attempt to mean all of them, and a challenge question with no chosen option is written as UNANSWERED (marks 0 of 1). ledger_source_rows() (slice B)
--     is now just the two readers joined, so the challenge rule is written ONCE (it was written twice before).
--   * the backfill preview reports would_write_unanswered; apply and reconcile need no change (they read the same rows). skipped_unanswered stays in the output and is 0 from now on.
--   * quizbox_league.evidence_with_attempt: a private read-time view that links every ledger row to its attempt (or challenge attempt), assessment and assignment. Phase 03 compares like with like by assessment
--     and needs it. Nothing is stored: the link is read from the row's own reference.
-- What an unanswered row is NOT: independence is UNKNOWN (nothing was observed), so a later rule that keeps only INDEPENDENT answers must keep an attempt's unanswered rows WITH its answered rows, never on their own, or
-- skipping would again be free (noted for Phase 03 slice I). A question that is in the ledger as unanswered is never rewritten if the learner later answers it: the attempt is submitted, the evidence is final.
-- Limits, stated plainly:
--   * evidence already written by slices B to D keeps what it has; the missing unanswered rows are added by the next backfill apply (reconcile shows them as missing_from_ledger) or by the live writers for new attempts;
--   * the attempt's question list is read from assessment_questions, the snapshot the attempt was graded against. An attempt that showed fewer questions than that list (if the app ever does that) would be given extra zeros;
--     the existing reconcile figure attempts.unrecorded_questions and the owner-run attempt-map check are the way to see it before turning the live writer on;
--   * a challenge question with no response row at all is not seen (only the questions that have a response row are known).
-- Not applied anywhere as this is written. Rollback: supabase/rollback/league_ledger_unanswered.sql (puts the slice B, C, D and F readers and the preview back and drops the view; rows already written stay: the ledger is append-only).
begin;

do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('assessment_questions','assessment_id'), ('assessment_questions','question_id'), ('assessment_questions','marks_snapshot'), ('assessment_questions','question_version_snapshot'),
                 ('responses','id'), ('responses','attempt_id'), ('responses','question_id'), ('attempts','id'), ('attempts','assessment_id'), ('attempts','assignment_id'), ('attempts','submitted_at'),
                 ('challenge_responses','chosen_index')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.revision_capture_windows') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204190000_league_response_revisions.sql first'; end if;
end $chk$;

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

-- ---------------------------------------------------------------------------------------------------------------------------------- the backfill preview, with the unanswered count (counts only)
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
           count(*) filter (where skip_reason is null and not in_ledger and outcome = 'UNANSWERED') as would_write_unanswered,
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

-- ---------------------------------------------------------------------------------------------------------------------------------- the link from a ledger row to its attempt (read-time, private)
--   source_ref             the ledger row's own reference, so a row can be found by it
--   attempt_id             the attempt (table attempts) for ASSIGNMENT, PRACTICE, SPONSOR and MOCK rows; null for CHALLENGE and for a reference that is neither a response id nor '<attempt>:<question>'
--   challenge_attempt_id   the challenge attempt for CHALLENGE rows
--   assessment_id, assignment_id, attempt_submitted_at   from that attempt; null when the attempt no longer exists
-- The reference is read by its shape (a response id, or two ids joined by a colon), never cast blindly.
create or replace view quizbox_league.evidence_with_attempt as
with e as (
  select l.*, (case when l.source_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'RESPONSE'
                    when l.source_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then 'PAIR' end) as ref_kind
    from quizbox_league.evidence_ledger l
), x as (
  select e.*, (case when e.source <> 'CHALLENGE' and e.ref_kind = 'PAIR' then left(e.source_ref, 36)::uuid end) as pair_attempt,
         (case when e.source = 'CHALLENGE' and e.ref_kind = 'PAIR' then left(e.source_ref, 36)::uuid end) as challenge_attempt
    from e
)
select x.id as ledger_id, x.learner_user_id, x.source, x.source_ref, x.occurred_at, x.question_id, x.outcome, x.marks_awarded, x.marks_available,
       coalesce(r.attempt_id, x.pair_attempt) as attempt_id, x.challenge_attempt as challenge_attempt_id,
       a.assessment_id, a.assignment_id, a.submitted_at as attempt_submitted_at
  from x
  left join public.responses r on x.source <> 'CHALLENGE' and r.id = (case when x.ref_kind = 'RESPONSE' then x.source_ref::uuid end)
  left join public.attempts a on a.id = coalesce(r.attempt_id, x.pair_attempt);

revoke all on quizbox_league.evidence_with_attempt from public, anon, authenticated;
revoke all on function quizbox_league.ledger_attempt_rows(uuid), quizbox_league.ledger_challenge_rows(uuid), quizbox_league.ledger_source_rows() from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
