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


notify pgrst, 'reload schema';
