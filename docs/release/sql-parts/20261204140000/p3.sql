-- Counts only: how much evidence exists, from which sources, with how much of it carrying a snapshot, an independence value and a version. Used to reconcile before any adapter is trusted.
create or replace function public.league_ledger_summary(p_market uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare res jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with l as (
    select x.*, (quizbox_league.ledger_status(x.id)) as st
      from quizbox_league.evidence_ledger x where p_market is null or x.market_id = p_market
  )
  select jsonb_build_object(
    'rows', (select count(*) from l),
    'learners', (select count(distinct learner_user_id) from l),
    'first_at', (select min(occurred_at) from l), 'last_at', (select max(occurred_at) from l),
    'with_snapshot', (select count(*) from l where enrolment_id is not null),
    'without_snapshot', (select count(*) from l where enrolment_id is null),
    'with_question_version', (select count(*) from l where question_version_id is not null),
    'by_source', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_outcome', coalesce((select jsonb_object_agg(outcome, n) from (select outcome, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_independence', coalesce((select jsonb_object_agg(independence, n) from (select independence, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_quality', coalesce((select jsonb_object_agg(evidence_quality, n) from (select evidence_quality, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_integrity', coalesce((select jsonb_object_agg(k, n) from (select st ->> 'integrity_status' k, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_eligibility', coalesce((select jsonb_object_agg(k, n) from (select st ->> 'eligibility' k, count(*) n from l group by 1) s), '{}'::jsonb))
  into res;
  return res;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- learner read
-- A learner's own evidence, newest first. Visible to the learner, an administrator, or a guardian whose consented link allows viewing progress; anyone else gets an empty list.
-- School staff do not see individual evidence through this function.
create or replace function public.league_evidence_for(p_learner uuid, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_ledger_on();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'source', r.source, 'source_ref', r.source_ref, 'occurred_at', r.occurred_at, 'outcome', r.outcome, 'marks_awarded', r.marks_awarded, 'marks_available', r.marks_available,
      'question_id', r.question_id, 'question_version_id', r.question_version_id, 'curriculum_node_id', r.curriculum_node_id, 'response_seconds', r.response_seconds,
      'independence', r.independence, 'evidence_quality', r.evidence_quality, 'level_code', r.level_code, 'institution_id', r.institution_id, 'enrolment_verification', r.enrolment_verification,
      'status', quizbox_league.ledger_status(r.id)) order by r.occurred_at desc, r.id)
    from (select * from quizbox_league.evidence_ledger e where e.learner_user_id = p_learner order by e.occurred_at desc, e.id limit p_limit) r), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.ledger_guard(), quizbox_league.status_event_guard(), quizbox_league.ledger_truncate_guard(), quizbox_league.ledger_enabled(), quizbox_league.require_ledger_on(), quizbox_league.ledger_status(uuid),
  quizbox_league.ledger_append(uuid, text, text, timestamptz, text, numeric, numeric, uuid, uuid, uuid, integer, text, text),
  public.league_ledger_set_status(uuid, text, text, text), public.league_ledger_summary(uuid), public.league_evidence_for(uuid, integer) from public, anon, authenticated;
grant execute on function public.league_ledger_set_status(uuid, text, text, text), public.league_ledger_summary(uuid), public.league_evidence_for(uuid, integer) to authenticated;


notify pgrst, 'reload schema';
