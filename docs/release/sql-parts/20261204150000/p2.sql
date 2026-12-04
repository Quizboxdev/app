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


notify pgrst, 'reload schema';
