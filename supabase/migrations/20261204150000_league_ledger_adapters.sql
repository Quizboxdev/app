-- QuizBox Academic League, Phase 02 (slice B): evidence from the existing engines into the ledger (migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- Adds, with NO change to any existing table, function, policy or trigger:
--   * quizbox_league.ledger_source_rows()   READ-ONLY: every answered or unanswered question of every submitted assignment attempt (source ASSIGNMENT) and every submitted, unexpired challenge attempt (source CHALLENGE),
--                                           shaped as ledger facts, each with a skip_reason when it must not be written. It is the one definition of "what the source says", used by all three functions below.
--   * public.league_ledger_backfill_preview()   administrators: counts only. What would be written, what would be skipped and why, how much would carry a snapshot, a question version and a curriculum node.
--   * public.league_ledger_backfill_apply(confirm, limit)   administrators: writes the rows the preview counted, in batches, through quizbox_league.ledger_append (the slice A writer). Needs confirm = true. Run until remaining is 0.
--   * public.league_ledger_reconcile()   administrators: compares the ledger with the source (R-03): rows missing, rows that no longer match, rows whose source is gone, and attempts whose recorded score disagrees with the answers.
-- There is NO live writer yet: nothing is written when a learner submits an attempt. Only the administrator's explicit apply writes, and only when flags.league_evidence_ledger (and flags.league_hierarchy) is on.
-- Decisions taken on the defaults recommended in the register, NOT yet confirmed by the owner (OD-07, OD-14, R-21):
--   * An unanswered question is NOT evidence (it is counted in the preview and skipped). The ledger could hold it (outcome UNANSWERED); this migration does not write it.
--   * Evidence quality is stored as a fact: an assignment in mode ASSESSMENT is CONTROLLED, in mode PRACTICE is SELF_PACED, a challenge is COMPETITION. What each is worth for ranking is decided later, not here.
--   * Independence is UNKNOWN for all of it: hint_used and attempt_number are constants in the source (DATA_AVAILABILITY_ASSESSMENT.md 5.2), so they cannot be trusted.
--   * The school and level come from the League's own enrolment valid on the evidence date (the slice A writer). Evidence from before the learner had an enrolment carries no snapshot and cannot count toward a school or level.
--   * A row whose marks are inconsistent (negative, more than the question was worth, or correct with zero marks) is skipped and counted, never rewritten.
-- A response time of 0 seconds is stored as unknown (the source defaults it to 0). The challenge engine keeps one duration per attempt, not per question, so challenge rows carry no response time and no question version.
-- Rollback: supabase/rollback/league_ledger_adapters.sql (drops these functions only; the ledger and anything written to it stay).
begin;

-- ---------------------------------------------------------------------------------------------------------------------------------- what the source says (read-only)
create or replace function quizbox_league.ledger_source_rows()
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select a.student_user_id, 'ASSIGNMENT'::text, r.id::text, r.answered_at,
         (case when r.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         r.marks_awarded::numeric, coalesce(av.marks, 1)::numeric,
         r.question_id, qv.id, q.curriculum_node_id, nullif(r.response_seconds, 0)::integer,
         'UNKNOWN'::text,
         (case when upper(coalesce(asg.mode, 'ASSESSMENT')) = 'PRACTICE' then 'SELF_PACED' else 'CONTROLLED' end)::text,
         (case when r.selected_answer is null or r.is_correct is null then 'UNANSWERED'
               when r.marks_awarded < 0 or r.marks_awarded > coalesce(av.marks, 1) or (r.is_correct and r.marks_awarded = 0) then 'INCONSISTENT_MARKS' end)::text
    from public.responses r
    join public.attempts a on a.id = r.attempt_id and a.status::text = 'submitted'
    join public.assignments asg on asg.id = a.assignment_id
    left join public.assignment_question_versions av on av.assignment_id = r.assignment_id and av.question_id = r.question_id
    left join public.question_versions qv on qv.question_id = r.question_id and qv.version_no = av.question_version
    left join public.questions q on q.id = r.question_id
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
           count(distinct learner_user_id) filter (where skip_reason is null and not in_ledger) as learners
      from s group by source
  ), q as (
    select source, jsonb_object_agg(evidence_quality, n) as by_quality from (select source, evidence_quality, count(*) n from s where skip_reason is null and not in_ledger group by 1, 2) z group by source
  )
  select jsonb_build_object(
    'sources', coalesce((select jsonb_object_agg(p.source, to_jsonb(p) - 'source' || jsonb_build_object('by_quality', coalesce(q.by_quality, '{}'::jsonb))) from per p left join q on q.source = p.source), '{}'::jsonb),
    'challenge_attempts_not_counted', (select count(*) from public.challenge_attempts ca where ca.submitted_at is null or ca.expired),
    'assignment_attempts_not_submitted', (select count(*) from public.attempts a where a.status::text <> 'submitted')) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- apply (batched, confirmed)
-- Writes the rows the preview counted as would_write, oldest first, at most p_limit per call (default 500, at most 5000). Run it again until remaining is 0. Each row goes through the slice A writer, so it is
-- idempotent and takes its snapshot there. Nothing in the source tables is touched. The audit log records each batch.
create or replace function public.league_ledger_backfill_apply(p_confirm boolean default false, p_limit integer default 500) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare t record; n integer := 0; left_n integer;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not coalesce(p_confirm, false) then raise exception 'LG_CONFIRMATION_REQUIRED' using errcode = '22023'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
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
-- For each source: rows the source holds against rows the ledger holds, and where they disagree. The ledger is never changed by this.
--   missing_from_ledger     writable source rows that are not in the ledger (not applied yet, or the source gained rows later)
--   differs_from_source     ledger rows whose outcome or marks no longer match the source row today (the source was edited after the evidence was written)
--   ledger_without_source   ledger rows whose source row no longer exists (the source was deleted; the evidence stays)
--   attempts_score_differs  submitted attempts whose recorded score is not the sum of their answers' marks (assignments) or not the number of correct answers (challenges)
--   assignment_unrecorded_questions  questions an assignment asked that have no response row at all (a learner who left them blank): informational, not evidence
create or replace function public.league_ledger_reconcile() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with s as (select x.* from quizbox_league.ledger_source_rows() x),
  src as (
    select source, count(*) as source_rows, count(*) filter (where skip_reason is null) as writable,
           count(*) filter (where skip_reason is not null) as skipped,
           count(*) filter (where skip_reason is null and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = s.source and l.source_ref = s.source_ref)) as missing_from_ledger
      from s group by source
  ), led as (
    select l.source, count(*) as ledger_rows,
           count(*) filter (where not exists (select 1 from s where s.source = l.source and s.source_ref = l.source_ref)) as ledger_without_source,
           count(*) filter (where exists (select 1 from s where s.source = l.source and s.source_ref = l.source_ref
                                            and (s.outcome is distinct from l.outcome or s.marks_awarded is distinct from l.marks_awarded or s.marks_available is distinct from l.marks_available))) as differs_from_source
      from quizbox_league.evidence_ledger l where l.source in ('ASSIGNMENT', 'CHALLENGE') group by l.source
  ), asg as (
    select count(*) filter (where a.score is not null and abs(a.score - coalesce(m.total, 0)) > 0.005) as score_differs,
           coalesce(sum(greatest(0, (select count(*) from public.assignment_question_versions v where v.assignment_id = a.assignment_id) - coalesce(m.n, 0))), 0) as unrecorded
      from public.attempts a
      left join (select attempt_id, sum(marks_awarded) as total, count(*) as n from public.responses group by attempt_id) m on m.attempt_id = a.id
     where a.status::text = 'submitted'
  ), chl as (
    select count(*) filter (where ca.score is not null and ca.score is distinct from coalesce(m.correct, 0)) as score_differs
      from public.challenge_attempts ca
      left join (select attempt_id, count(*) filter (where is_correct) as correct from public.challenge_responses group by attempt_id) m on m.attempt_id = ca.id
     where ca.submitted_at is not null and not ca.expired
  )
  select jsonb_build_object(
    'ASSIGNMENT', jsonb_build_object('source_rows', coalesce((select source_rows from src where source = 'ASSIGNMENT'), 0), 'writable', coalesce((select writable from src where source = 'ASSIGNMENT'), 0),
        'skipped', coalesce((select skipped from src where source = 'ASSIGNMENT'), 0), 'ledger_rows', coalesce((select ledger_rows from led where source = 'ASSIGNMENT'), 0),
        'missing_from_ledger', coalesce((select missing_from_ledger from src where source = 'ASSIGNMENT'), 0), 'differs_from_source', coalesce((select differs_from_source from led where source = 'ASSIGNMENT'), 0),
        'ledger_without_source', coalesce((select ledger_without_source from led where source = 'ASSIGNMENT'), 0),
        'attempts_score_differs', (select score_differs from asg), 'assignment_unrecorded_questions', (select unrecorded from asg)),
    'CHALLENGE', jsonb_build_object('source_rows', coalesce((select source_rows from src where source = 'CHALLENGE'), 0), 'writable', coalesce((select writable from src where source = 'CHALLENGE'), 0),
        'skipped', coalesce((select skipped from src where source = 'CHALLENGE'), 0), 'ledger_rows', coalesce((select ledger_rows from led where source = 'CHALLENGE'), 0),
        'missing_from_ledger', coalesce((select missing_from_ledger from src where source = 'CHALLENGE'), 0), 'differs_from_source', coalesce((select differs_from_source from led where source = 'CHALLENGE'), 0),
        'ledger_without_source', coalesce((select ledger_without_source from led where source = 'CHALLENGE'), 0),
        'attempts_score_differs', (select score_differs from chl))) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.ledger_source_rows(), public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile() from public, anon, authenticated;
grant execute on function public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile() to authenticated;

commit;
notify pgrst, 'reload schema';
