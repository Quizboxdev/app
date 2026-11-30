-- 12. Manage Scheduled Assignments (pause, resume, cancel future) -------------------------------
create or replace function public.qb_manage_scheduled_assignment(
  p_action text,
  p_id uuid,
  p_scope text default 'occurrence'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_sa public.scheduled_assignments;
  v_updated integer := 0;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if p_action not in ('pause', 'resume', 'cancel') then raise exception 'QB_INVALID_ACTION'; end if;

  if p_scope = 'series' then
    update public.scheduled_assignment_series
    set status = case p_action when 'pause' then 'paused' when 'resume' then 'active' else 'cancelled' end,
        updated_at = now()
    where id = p_id and (owner_user_id = v_uid or public.qb_is_platform_admin());

    update public.scheduled_assignments sa
    set status = case p_action when 'pause' then 'paused' when 'resume' then 'published' else 'cancelled' end,
        updated_at = now()
    where sa.series_id = p_id
      and (sa.owner_user_id = v_uid or public.qb_is_platform_admin())
      and sa.available_at > now()
      and not exists (
        select 1 from public.scheduled_assignment_allocations saa
        where saa.scheduled_assignment_id = sa.id and saa.status = 'completed'
      );
    get diagnostics v_updated = row_count;
  else
    select * into v_sa from public.scheduled_assignments where id = p_id;
    if v_sa.id is null or (v_sa.owner_user_id <> v_uid and not public.qb_is_platform_admin()) then
      raise exception 'QB_FORBIDDEN' using errcode = '42501';
    end if;

    update public.scheduled_assignments
    set status = case p_action when 'pause' then 'paused' when 'resume' then 'published' else 'cancelled' end,
        updated_at = now()
    where id = p_id;

    if p_action = 'cancel' then
      update public.scheduled_assignment_allocations
      set status = 'cancelled', updated_at = now()
      where scheduled_assignment_id = p_id and status <> 'completed';
    end if;
    v_updated := 1;
  end if;

  return jsonb_build_object('ok', true, 'updated', v_updated);
end $$;

-- 13. Learner My Learning Plan & Start Scheduled Attempt ----------------------------------------
create or replace function public.qb_learner_learning_plan(p_timezone text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tz text;
  v_today date;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  select coalesce(nullif(p_timezone, ''), timezone, 'Africa/Accra') into v_tz from public.profiles where id = v_uid;
  v_today := (now() at time zone v_tz)::date;

  return jsonb_build_object(
    'today', v_today,
    'timezone', v_tz,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'allocation_id', saa.id,
        'scheduled_assignment_id', sa.id,
        'assessment_id', sa.assessment_id,
        'origin', sa.origin,
        'assigned_by_name', op.full_name,
        'subject_code', sa.subject_code,
        'subject_name', sa.subject_name,
        'title', sa.title,
        'local_date', sa.local_date,
        'question_count', sa.question_count,
        'target_score_pct', sa.target_score_pct,
        'late_policy', sa.late_policy,
        'available_at', saa.available_at,
        'due_at', saa.due_at,
        'status', case
          when saa.status = 'cancelled' or sa.status = 'cancelled' then 'cancelled'
          when sa.status = 'paused' then 'paused'
          when saa.status = 'completed' then 'completed'
          when saa.due_at < now() then 'overdue'
          when saa.available_at <= now() and saa.status = 'scheduled' then 'available'
          else saa.status
        end,
        'completed_at', saa.completed_at,
        'completed_late', saa.completed_late,
        'first_attempt_id', saa.first_attempt_id,
        'first_score_pct', saa.first_score_pct,
        'first_correct', saa.first_correct,
        'first_total', saa.first_total,
        'target_met', saa.target_met,
        'reward', case when rr.id is not null and rr.status = 'promised' then jsonb_build_object(
          'reward_type', rr.reward_type,
          'currency_code', rr.currency_code,
          'amount_minor', rr.amount_minor,
          'noncash_label', rr.noncash_label,
          'min_score_pct', rr.min_score_pct,
          'ledger_status', rl.status
        ) else null end
      ) order by sa.local_date asc, saa.due_at asc)
      from public.scheduled_assignment_allocations saa
      join public.scheduled_assignments sa on sa.id = saa.scheduled_assignment_id
      join public.profiles op on op.id = sa.owner_user_id
      left join public.reward_rules rr on rr.scheduled_assignment_id = sa.id
      left join public.reward_ledger rl on rl.reward_rule_id = rr.id and rl.allocation_id = saa.id
      where saa.student_user_id = v_uid
        and saa.status <> 'cancelled'
        and sa.status <> 'cancelled'
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.qb_start_scheduled_attempt(
  p_allocation_id uuid,
  p_client_session_id text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_alloc public.scheduled_assignment_allocations;
  v_sa public.scheduled_assignments;
  v_res jsonb;
  v_attempt_id uuid;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;

  select * into v_alloc from public.scheduled_assignment_allocations where id = p_allocation_id for update;
  if v_alloc.id is null or v_alloc.student_user_id <> v_uid then
    raise exception 'QB_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_sa from public.scheduled_assignments where id = v_alloc.scheduled_assignment_id;
  if v_sa.id is null or v_sa.status <> 'published' or v_alloc.status = 'cancelled' then
    raise exception 'QB_ASSIGNMENT_UNAVAILABLE';
  end if;
  if v_alloc.available_at > now() then
    raise exception 'QB_ASSIGNMENT_NOT_OPEN';
  end if;
  if v_sa.late_policy = 'block_late' and v_alloc.due_at < now() then
    raise exception 'QB_ASSIGNMENT_OVERDUE_LOCKED';
  end if;

  v_res := public.qb_start_attempt(v_sa.assessment_id, null, null, coalesce(p_client_session_id, gen_random_uuid()::text));
  v_attempt_id := (v_res->>'attempt_id')::uuid;

  if v_attempt_id is not null then
    update public.attempts
    set scheduled_assignment_id = v_sa.id, allocation_id = v_alloc.id
    where id = v_attempt_id and scheduled_assignment_id is null;

    if v_alloc.status in ('scheduled', 'available') then
      update public.scheduled_assignment_allocations
      set status = 'in_progress', updated_at = now()
      where id = v_alloc.id;
    end if;
  end if;

  return v_res;
end $$;
