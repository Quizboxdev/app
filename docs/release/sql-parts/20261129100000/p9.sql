-- 16. Active Learning Heartbeat & Learning Goals ------------------------------------------------
create or replace function public.qb_record_learning_heartbeat(
  p_session_id uuid,
  p_attempt_id uuid default null,
  p_allocation_id uuid default null,
  p_subject_code text default null,
  p_dedup_key text default null,
  p_active_seconds integer default 30,
  p_ended boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_sess public.learning_sessions;
  v_secs integer := least(120, greatest(0, coalesce(p_active_seconds, 0)));
  v_end timestamptz := now();
  v_start timestamptz := now() - make_interval(secs => least(120, greatest(0, coalesce(p_active_seconds, 0))));
  v_key text := coalesce(nullif(trim(coalesce(p_dedup_key, '')), ''), gen_random_uuid()::text);
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;

  if p_session_id is not null then
    select * into v_sess from public.learning_sessions where id = p_session_id and student_user_id = v_uid;
  end if;

  if v_sess.id is null then
    insert into public.learning_sessions(student_user_id, attempt_id, allocation_id, subject_code, status)
    values (v_uid, p_attempt_id, p_allocation_id, p_subject_code, case when p_ended then 'ended' else 'active' end)
    returning * into v_sess;
  else
    update public.learning_sessions
    set last_heartbeat_at = v_end,
        ended_at = case when p_ended then v_end else ended_at end,
        status = case when p_ended then 'ended' else 'active' end
    where id = v_sess.id returning * into v_sess;
  end if;

  if v_secs > 0 then
    insert into public.learning_activity_intervals(session_id, student_user_id, dedup_key, interval_start, interval_end, active_seconds)
    values (v_sess.id, v_uid, v_key, v_start, v_end, v_secs)
    on conflict (session_id, dedup_key) do nothing;
  end if;

  return jsonb_build_object('session_id', v_sess.id, 'recorded_seconds', v_secs);
end $$;

create or replace function public.qb_upsert_learning_goal(
  p_student_user_id uuid,
  p_goal_type text,
  p_target_value integer,
  p_active_days integer[] default array[1,2,3,4,5],
  p_timezone text default 'Africa/Accra'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_goal public.learning_goals;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if not (v_uid = p_student_user_id or quizbox_core.relationship_allows(v_uid, p_student_user_id, 'can_view_progress')) then
    raise exception 'QB_FORBIDDEN' using errcode = '42501';
  end if;

  update public.learning_goals
  set status = 'archived', effective_to = current_date, updated_at = now()
  where student_user_id = p_student_user_id and goal_type = p_goal_type and status = 'active';

  insert into public.learning_goals(owner_user_id, student_user_id, goal_type, target_value, active_days, timezone)
  values (v_uid, p_student_user_id, p_goal_type, p_target_value, coalesce(p_active_days, array[1,2,3,4,5]), coalesce(nullif(p_timezone, ''), 'Africa/Accra'))
  returning * into v_goal;

  return to_jsonb(v_goal);
end $$;
