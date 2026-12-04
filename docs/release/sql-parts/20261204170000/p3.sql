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
