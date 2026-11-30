-- 14. Finalize Scheduled Attempt & Idempotent Reward Qualification --------------------------------
create or replace function public.qb_finalize_scheduled_attempt(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_attempt public.attempts;
  v_alloc public.scheduled_assignment_allocations;
  v_sa public.scheduled_assignments;
  v_rule public.reward_rules;
  v_ledger public.reward_ledger;
  v_late boolean := false;
  v_qualifies boolean := false;
  v_total integer;
  v_correct integer;
  v_is_first boolean := false;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;

  select * into v_attempt from public.attempts where id = p_attempt_id;
  if v_attempt.id is null or v_attempt.student_user_id <> v_uid then
    raise exception 'QB_FORBIDDEN' using errcode = '42501';
  end if;
  if v_attempt.allocation_id is null or v_attempt.status not in ('submitted', 'expired') then
    return jsonb_build_object('scheduled', false);
  end if;

  select * into v_alloc from public.scheduled_assignment_allocations where id = v_attempt.allocation_id for update;
  select * into v_sa from public.scheduled_assignments where id = v_alloc.scheduled_assignment_id;

  v_late := coalesce(v_attempt.submitted_at, now()) > v_alloc.due_at;
  v_total := coalesce(v_attempt.total_marks, v_sa.question_count, 0)::integer;
  v_correct := coalesce(v_attempt.correct_count, 0);
  v_is_first := v_alloc.first_attempt_id is null or v_alloc.first_attempt_id = v_attempt.id;

  if v_is_first then
    update public.scheduled_assignment_allocations
    set status = 'completed',
        first_attempt_id = v_attempt.id,
        best_attempt_id = v_attempt.id,
        completed_at = coalesce(v_attempt.submitted_at, now()),
        completed_late = v_late,
        first_score_pct = v_attempt.percentage,
        first_correct = v_correct,
        first_total = v_total,
        target_met = case when v_sa.target_score_pct is not null
          then (v_correct * 100.0 >= v_total * v_sa.target_score_pct)
          else null end,
        updated_at = now()
    where id = v_alloc.id
    returning * into v_alloc;
  end if;

  select * into v_rule from public.reward_rules where scheduled_assignment_id = v_sa.id and status = 'promised';
  if v_rule.id is not null and v_total > 0 then
    -- Exact threshold check: correct * 100 >= total * min_score_pct (never rounded display!)
    v_qualifies := (v_correct * 100.0 >= v_total * v_rule.min_score_pct);
    if v_rule.eligibility_policy = 'first_on_time' and (not v_is_first or v_late) then
      v_qualifies := false;
    elsif v_rule.eligibility_policy = 'first_any' and not v_is_first then
      v_qualifies := false;
    elsif v_rule.eligibility_policy = 'best_before_due' and v_late then
      v_qualifies := false;
    end if;

    if v_qualifies then
      insert into public.reward_ledger(
        issuer_user_id, student_user_id, reward_rule_id, scheduled_assignment_id,
        allocation_id, qualifying_attempt_id, reward_type, currency_code,
        amount_minor, noncash_label, status, earned_at
      ) values (
        v_rule.issuer_user_id, v_uid, v_rule.id, v_sa.id,
        v_alloc.id, v_attempt.id, v_rule.reward_type, v_rule.currency_code,
        v_rule.amount_minor, v_rule.noncash_label, 'earned', now()
      )
      on conflict (reward_rule_id, allocation_id) do nothing
      returning * into v_ledger;

      if v_ledger.id is not null then
        insert into public.reward_ledger_events(reward_ledger_id, actor_user_id, prior_status, new_status, reason, metadata)
        values (v_ledger.id, v_uid, null, 'earned', 'qualifying_attempt_submitted',
                jsonb_build_object('attempt_id', v_attempt.id, 'correct', v_correct, 'total', v_total));

        insert into public.notifications(recipient_user_id, recipient_role, type, title, message, entity_type, entity_id)
        values (
          v_rule.issuer_user_id,
          case when v_rule.issuer_role = 'teacher' then 'teacher'::public.qb_role else 'sponsor'::public.qb_role end,
          'reward',
          'Reward earned: ' || v_sa.subject_name,
          'Target reached (' || v_correct || '/' || v_total || '). Ready for your approval.',
          'reward_ledger', v_ledger.id
        );
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'scheduled', true,
    'allocation_id', v_alloc.id,
    'completed_late', v_alloc.completed_late,
    'target_met', v_alloc.target_met,
    'reward_earned', v_ledger.id is not null
  );
end $$;

-- 15. Reward Approval & Fulfilment RPC ----------------------------------------------------------
create or replace function public.qb_reward_decide(
  p_ledger_id uuid,
  p_action text,
  p_reason text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_rl public.reward_ledger;
  v_prior text;
  v_next text;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if p_action not in ('approve', 'fulfil', 'approve_and_fulfil', 'void') then
    raise exception 'QB_INVALID_ACTION';
  end if;

  select * into v_rl from public.reward_ledger where id = p_ledger_id for update;
  if v_rl.id is null then raise exception 'QB_NOT_FOUND'; end if;
  if v_rl.issuer_user_id <> v_uid and not public.qb_is_platform_admin() then
    raise exception 'QB_FORBIDDEN' using errcode = '42501';
  end if;

  v_prior := v_rl.status;

  if p_action = 'approve' then
    if v_prior <> 'earned' then raise exception 'QB_INVALID_TRANSITION'; end if;
    v_next := 'approved';
    update public.reward_ledger set status = 'approved', approved_at = now(), approved_by = v_uid, updated_at = now()
    where id = p_ledger_id returning * into v_rl;
  elsif p_action = 'fulfil' then
    if v_prior not in ('earned', 'approved') then raise exception 'QB_INVALID_TRANSITION'; end if;
    v_next := 'fulfilled';
    update public.reward_ledger
    set status = 'fulfilled',
        approved_at = coalesce(approved_at, now()),
        approved_by = coalesce(approved_by, v_uid),
        fulfilled_at = now(),
        fulfilled_by = v_uid,
        updated_at = now()
    where id = p_ledger_id returning * into v_rl;
  elsif p_action = 'approve_and_fulfil' then
    if v_prior not in ('earned', 'approved') then raise exception 'QB_INVALID_TRANSITION'; end if;
    v_next := 'fulfilled';
    update public.reward_ledger
    set status = 'fulfilled',
        approved_at = coalesce(approved_at, now()),
        approved_by = coalesce(approved_by, v_uid),
        fulfilled_at = now(),
        fulfilled_by = v_uid,
        updated_at = now()
    where id = p_ledger_id returning * into v_rl;
  elsif p_action = 'void' then
    if v_prior = 'voided' then raise exception 'QB_INVALID_TRANSITION'; end if;
    if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'QB_REASON_REQUIRED'; end if;
    v_next := 'voided';
    update public.reward_ledger
    set status = 'voided', voided_at = now(), void_reason = trim(p_reason), updated_at = now()
    where id = p_ledger_id returning * into v_rl;
  end if;

  insert into public.reward_ledger_events(reward_ledger_id, actor_user_id, prior_status, new_status, reason)
  values (v_rl.id, v_uid, v_prior, v_next, nullif(trim(coalesce(p_reason, '')), ''));

  return to_jsonb(v_rl);
end $$;
