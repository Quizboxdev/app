-- One open request per result (whatever its revision) or badge, and at most five open per learner. There is no deadline for asking.
create or replace function public.league_review_open(p_learner uuid, p_target_type text, p_target uuid, p_statement text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_type text := upper(btrim(coalesce(p_target_type, ''))); v_as text; r quizbox_league.index_results; a quizbox_league.badge_awards; d quizbox_league.disputes;
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null or p_target is null or v_type not in ('RESULT', 'BADGE') then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() = p_learner then v_as := 'LEARNER';
  elsif quizbox_league.consented_guardian(auth.uid(), p_learner) then v_as := 'GUARDIAN';
  else raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_statement, ''))) not between 10 and 1000 then raise exception 'LG_STATEMENT_INVALID' using errcode = '22023'; end if;
  if v_type = 'RESULT' then
    select * into r from quizbox_league.disputable_results(p_learner) x where x.id = p_target;
    if not found then raise exception 'LG_DISPUTE_TARGET_NOT_FOUND' using errcode = 'P0002'; end if;
  else
    select * into a from quizbox_league.badge_awards x where x.id = p_target and x.recipient_user_id = p_learner;
    if not found then raise exception 'LG_DISPUTE_TARGET_NOT_FOUND' using errcode = 'P0002'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('league_integrity:' || p_learner::text, 0));
  if exists (select 1 from quizbox_league.disputes x where x.learner_user_id = p_learner and x.target_type = v_type and quizbox_league.dispute_status(x.id) = 'OPEN'
       and case when v_type = 'BADGE' then x.award_id = a.id
                else x.policy_version_id = r.policy_version_id and x.index_code = r.index_code and x.period_id = r.period_id and x.baseline_period_id is not distinct from r.baseline_period_id end) then
    raise exception 'LG_DISPUTE_OPEN' using errcode = '55000';
  end if;
  if (select count(*) from quizbox_league.disputes x where x.learner_user_id = p_learner and quizbox_league.dispute_status(x.id) = 'OPEN') >= 5 then raise exception 'LG_DISPUTE_LIMIT' using errcode = '55000'; end if;
  insert into quizbox_league.disputes(learner_user_id, opened_by, opened_as, target_type, result_id, award_id, policy_version_id, index_code, period_id, baseline_period_id, statement)
    values (p_learner, auth.uid(), v_as, v_type, r.id, a.id, r.policy_version_id, r.index_code, r.period_id, r.baseline_period_id, btrim(p_statement)) returning * into d;
  perform quizbox_league.integrity_record('DISPUTE_OPENED', p_learner, 'dispute', d.id, jsonb_build_object('opened_as', v_as, 'target_type', v_type));
  return jsonb_build_object('dispute_id', d.id, 'status', 'OPEN');
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.integrity_guard(), quizbox_league.integrity_enabled(), quizbox_league.require_integrity_on(), quizbox_league.require_integrity_admin(),
  quizbox_league.consented_guardian(uuid, uuid), quizbox_league.integrity_record(text, uuid, text, uuid, jsonb), quizbox_league.held(uuid, uuid, text), quizbox_league.dispute_status(uuid),
  quizbox_league.period_label(uuid), quizbox_league.dispute_subject(text, uuid, text, uuid), quizbox_league.disputable_results(uuid),
  quizbox_league.hold_badge_check(), quizbox_league.hold_publication_check(), quizbox_league.watch_ledger_status(), quizbox_league.watch_badge_event() from public, anon, authenticated;
revoke all on function public.league_integrity_queue(integer), public.league_integrity_dispute(uuid), public.league_integrity_trail(uuid, integer), public.league_integrity_flag_result(uuid, text, text),
  public.league_integrity_hold_place(text, uuid, text), public.league_integrity_hold_release(uuid, text), public.league_integrity_dispute_decide(uuid, text, text, text),
  public.league_review_targets(uuid), public.league_review_status(uuid), public.league_review_open(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.league_integrity_queue(integer), public.league_integrity_dispute(uuid), public.league_integrity_trail(uuid, integer), public.league_integrity_flag_result(uuid, text, text),
  public.league_integrity_hold_place(text, uuid, text), public.league_integrity_hold_release(uuid, text), public.league_integrity_dispute_decide(uuid, text, text, text),
  public.league_review_targets(uuid), public.league_review_status(uuid), public.league_review_open(uuid, text, uuid, text) to authenticated;


notify pgrst, 'reload schema';
