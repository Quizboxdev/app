create or replace function public.league_integrity_hold_release(p_hold uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare h quizbox_league.integrity_holds;
begin
  perform quizbox_league.require_integrity_admin();
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into h from quizbox_league.integrity_holds where id = p_hold;
  if not found then raise exception 'LG_HOLD_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id) then raise exception 'LG_HOLD_RELEASED' using errcode = '55000'; end if;
  insert into quizbox_league.integrity_hold_releases(hold_id, reason, released_by) values (h.id, btrim(p_reason), auth.uid());
  perform quizbox_league.integrity_record('HOLD_RELEASED', h.learner_user_id, 'hold', h.id, jsonb_build_object('reason', btrim(p_reason)));
  perform quizbox_core.audit('league.integrity_hold_released', 'league_integrity_hold', h.id, '{}'::jsonb);
  return jsonb_build_object('hold_id', h.id, 'released', true);
end $fn$;

-- Records a decision and nothing else: it changes no result, badge or hold. A correction is made with the existing tools (recompute with a reason, revoke, release).
create or replace function public.league_integrity_dispute_decide(p_dispute uuid, p_outcome text, p_reason text, p_message text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d quizbox_league.disputes; v_outcome text := upper(btrim(coalesce(p_outcome, ''))); v_message text := nullif(btrim(coalesce(p_message, '')), '');
begin
  perform quizbox_league.require_integrity_admin();
  if v_outcome not in ('UPHELD', 'REJECTED') then raise exception 'LG_DECISION_INVALID' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if v_message is not null and length(v_message) not between 3 and 500 then raise exception 'LG_MESSAGE_INVALID' using errcode = '22023'; end if;
  select * into d from quizbox_league.disputes where id = p_dispute;
  if not found then raise exception 'LG_DISPUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if auth.uid() = d.learner_user_id or auth.uid() = d.opened_by or quizbox_league.consented_guardian(auth.uid(), d.learner_user_id) then raise exception 'LG_SELF_DECISION' using errcode = '42501'; end if;
  insert into quizbox_league.dispute_decisions(dispute_id, outcome, reason, learner_message, decided_by) values (d.id, v_outcome, btrim(p_reason), v_message, auth.uid());
  perform quizbox_league.integrity_record('DISPUTE_' || v_outcome, d.learner_user_id, 'dispute', d.id, jsonb_build_object('reason', btrim(p_reason), 'learner_message', v_message));
  perform quizbox_core.audit('league.integrity_dispute_decided', 'league_dispute', d.id, jsonb_build_object('outcome', v_outcome));
  return jsonb_build_object('dispute_id', d.id, 'status', v_outcome);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the learner and the consented guardian
-- What can be asked about. Anyone who is not the learner or a consented guardian gets authorized = false and nothing else.
create or replace function public.league_review_targets(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner) then return jsonb_build_object('authorized', false, 'targets', '[]'::jsonb); end if;
  return jsonb_build_object('authorized', true, 'targets',
    coalesce((select jsonb_agg(jsonb_build_object('target_type', 'RESULT', 'target_id', r.id, 'subject', quizbox_league.dispute_subject('RESULT', null, r.index_code, r.period_id)) order by r.computed_at desc, r.id)
                from quizbox_league.disputable_results(p_learner) r), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('target_type', 'BADGE', 'target_id', a.id, 'subject', quizbox_league.dispute_subject('BADGE', a.id, null, null)) order by a.awarded_at desc, a.id)
                from quizbox_league.badge_awards a where a.recipient_user_id = p_learner), '[]'::jsonb));
end $fn$;

-- The requests about a learner and where each stands. Never the internal reason, the administrator, a flag or a hold.
create or replace function public.league_review_status(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner) then return jsonb_build_object('authorized', false, 'requests', '[]'::jsonb); end if;
  return jsonb_build_object('authorized', true, 'requests', coalesce((
    select jsonb_agg(jsonb_build_object('dispute_id', x.id, 'target_type', x.target_type, 'subject', quizbox_league.dispute_subject(x.target_type, x.award_id, x.index_code, x.period_id),
             'opened_as', x.opened_as, 'opened_at', x.opened_at, 'statement', x.statement, 'status', quizbox_league.dispute_status(x.id),
             'message', c.learner_message, 'decided_at', c.decided_at) order by x.opened_at desc, x.id)
      from (select * from quizbox_league.disputes d where d.learner_user_id = p_learner order by d.opened_at desc, d.id limit 100) x
      left join lateral (select learner_message, decided_at from quizbox_league.dispute_decisions z where z.dispute_id = x.id order by z.seq desc limit 1) c on true), '[]'::jsonb));
end $fn$;
