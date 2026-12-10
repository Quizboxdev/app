-- One review request with the evidence an administrator needs to decide it, and every decision made on it.
create or replace function public.league_integrity_dispute(p_dispute uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare d quizbox_league.disputes; facts jsonb;
begin
  perform quizbox_league.require_integrity_admin();
  select * into d from quizbox_league.disputes where id = p_dispute;
  if not found then raise exception 'LG_DISPUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if d.target_type = 'RESULT' then
    select jsonb_build_object('result_id', r.id, 'status', r.status, 'value', r.value, 'total_seconds', r.total_seconds, 'revision_no', r.revision_no, 'computed_at', r.computed_at, 'policy_version_id', r.policy_version_id,
             'latest_revision_no', (select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id = r.policy_version_id and x.index_code = r.index_code and x.learner_user_id = r.learner_user_id
                                      and x.period_id = r.period_id and x.baseline_period_id is not distinct from r.baseline_period_id))
      into facts from quizbox_league.index_results r where r.id = d.result_id;
  else
    select jsonb_build_object('award_id', a.id, 'credential_id', a.credential_id, 'material', a.material, 'rank', a.exact_rank, 'eligible_cohort', a.eligible_cohort, 'verification_status', a.verification_status,
             'revocation_reason', a.revocation_reason, 'awarded_at', a.awarded_at) into facts from quizbox_league.badge_awards a where a.id = d.award_id;
  end if;
  return jsonb_build_object('dispute_id', d.id, 'learner_user_id', d.learner_user_id, 'learner_name', (select p.full_name from public.profiles p where p.id = d.learner_user_id), 'opened_as', d.opened_as,
    'opened_at', d.opened_at, 'statement', d.statement, 'target_type', d.target_type, 'subject', quizbox_league.dispute_subject(d.target_type, d.award_id, d.index_code, d.period_id),
    'status', quizbox_league.dispute_status(d.id), 'facts', facts,
    'active_holds', (select count(*) from quizbox_league.integrity_holds h where h.learner_user_id = d.learner_user_id and not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id)),
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('outcome', x.outcome, 'reason', x.reason, 'learner_message', x.learner_message, 'decided_by', x.decided_by, 'decided_at', x.decided_at) order by x.seq)
                             from quizbox_league.dispute_decisions x where x.dispute_id = d.id), '[]'::jsonb));
end $fn$;

create or replace function public.league_integrity_trail(p_learner uuid default null, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('seq', x.seq, 'at', x.at, 'actor_user_id', x.actor_user_id, 'action', x.action, 'learner_user_id', x.learner_user_id, 'ref_type', x.ref_type, 'ref_id', x.ref_id,
           'details', x.details) order by x.seq desc)
    from (select * from quizbox_league.integrity_audit a where p_learner is null or a.learner_user_id = p_learner order by a.seq desc limit p_limit) x), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator decisions
-- A flag marks a stored result for a person to look at. It changes no figure and blocks nothing: a hold blocks.
create or replace function public.league_integrity_flag_result(p_result uuid, p_status text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare r quizbox_league.index_results; v_status text := upper(btrim(coalesce(p_status, '')));
begin
  perform quizbox_league.require_integrity_admin();
  if v_status not in ('FLAGGED', 'CLEARED', 'CONFIRMED') then raise exception 'LG_DECISION_INVALID' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into r from quizbox_league.index_results where id = p_result;
  if not found then raise exception 'LG_RESULT_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status <> 'FLAGGED' and not exists (select 1 from quizbox_league.result_flag_events e where e.learner_user_id = r.learner_user_id and e.policy_version_id = r.policy_version_id
       and e.index_code = r.index_code and e.period_id = r.period_id and e.baseline_period_id is not distinct from r.baseline_period_id) then
    raise exception 'LG_DECISION_INVALID' using errcode = '22023';
  end if;
  insert into quizbox_league.result_flag_events(learner_user_id, result_id, policy_version_id, index_code, period_id, baseline_period_id, status, reason, set_by)
    values (r.learner_user_id, r.id, r.policy_version_id, r.index_code, r.period_id, r.baseline_period_id, v_status, btrim(p_reason), auth.uid());
  perform quizbox_league.integrity_record('RESULT_' || v_status, r.learner_user_id, 'index_result', r.id, jsonb_build_object('reason', btrim(p_reason)));
  perform quizbox_core.audit('league.integrity_flag_result', 'league_index_result', r.id, jsonb_build_object('status', v_status));
  return jsonb_build_object('result_id', r.id, 'status', v_status);
end $fn$;

-- Kind LEARNER (p_ref is the learner: every term and index), RESULT (p_ref is a stored result: its term and index) or BADGE (p_ref is an award: its term).
create or replace function public.league_integrity_hold_place(p_kind text, p_ref uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_kind text := upper(btrim(coalesce(p_kind, ''))); lrn uuid; per uuid; idx text; rid uuid; aid uuid; h quizbox_league.integrity_holds;
begin
  perform quizbox_league.require_integrity_admin();
  if v_kind not in ('LEARNER', 'RESULT', 'BADGE') or p_ref is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if v_kind = 'LEARNER' then
    select p.id into lrn from public.profiles p where p.id = p_ref;
    if lrn is null then raise exception 'LG_LEARNER_NOT_FOUND' using errcode = 'P0002'; end if;
  elsif v_kind = 'RESULT' then
    select r.learner_user_id, r.period_id, r.index_code, r.id into lrn, per, idx, rid from quizbox_league.index_results r where r.id = p_ref;
    if lrn is null then raise exception 'LG_RESULT_NOT_FOUND' using errcode = 'P0002'; end if;
  else
    select a.recipient_user_id, a.award_period_id, a.id into lrn, per, aid from quizbox_league.badge_awards a where a.id = p_ref;
    if lrn is null then raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('league_integrity:' || lrn::text, 0));
  if exists (select 1 from quizbox_league.integrity_holds x where x.learner_user_id = lrn and x.period_id is not distinct from per and x.index_code is not distinct from idx
       and not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = x.id)) then
    raise exception 'LG_HOLD_EXISTS' using errcode = '55000';
  end if;
  insert into quizbox_league.integrity_holds(learner_user_id, kind, period_id, index_code, result_id, award_id, reason, placed_by)
    values (lrn, v_kind, per, idx, rid, aid, btrim(p_reason), auth.uid()) returning * into h;
  perform quizbox_league.integrity_record('HOLD_PLACED', lrn, 'hold', h.id, jsonb_build_object('kind', v_kind, 'period_id', per, 'index', idx, 'reason', h.reason));
  perform quizbox_core.audit('league.integrity_hold_placed', 'league_integrity_hold', h.id, jsonb_build_object('kind', v_kind));
  return jsonb_build_object('hold_id', h.id, 'kind', h.kind, 'learner_user_id', h.learner_user_id, 'period_id', h.period_id, 'index', h.index_code);
end $fn$;
