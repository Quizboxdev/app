create or replace function public.qb_teacher_scheduled_analytics(p_class_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;

  return jsonb_build_object(
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'scheduled_assignment_id', sa.id,
        'title', sa.title,
        'subject_name', sa.subject_name,
        'subject_code', sa.subject_code,
        'class_id', sa.class_id,
        'local_date', sa.local_date,
        'due_at', sa.due_at,
        'question_count', sa.question_count,
        'target_score_pct', sa.target_score_pct,
        'status', sa.status,
        'assigned_count', (select count(*)::integer from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.status <> 'cancelled'),
        'started_count', (select count(*)::integer from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.status in ('in_progress', 'completed')),
        'completed_count', (select count(*)::integer from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.status = 'completed'),
        'on_time_count', (select count(*)::integer from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.status = 'completed' and not x.completed_late),
        'avg_first_score', (select round(avg(x.first_score_pct), 2) from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.status = 'completed' and x.first_score_pct is not null),
        'target_met_count', (select count(*)::integer from public.scheduled_assignment_allocations x where x.scheduled_assignment_id = sa.id and x.target_met = true)
      ) order by sa.local_date desc, sa.created_at desc)
      from public.scheduled_assignments sa
      where sa.owner_user_id = v_uid
        and sa.origin = 'school'
        and (p_class_id is null or sa.class_id = p_class_id)
    ), '[]'::jsonb),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'allocation_id', saa.id,
        'scheduled_assignment_id', sa.id,
        'student_user_id', saa.student_user_id,
        'student_name', p.full_name,
        'subject_name', sa.subject_name,
        'title', sa.title,
        'local_date', sa.local_date,
        'due_at', saa.due_at,
        'status', saa.status,
        'completed_at', saa.completed_at,
        'completed_late', saa.completed_late,
        'first_score_pct', saa.first_score_pct,
        'target_met', saa.target_met
      ) order by sa.local_date desc, p.full_name asc)
      from public.scheduled_assignment_allocations saa
      join public.scheduled_assignments sa on sa.id = saa.scheduled_assignment_id
      join public.profiles p on p.id = saa.student_user_id
      where sa.owner_user_id = v_uid
        and sa.origin = 'school'
        and (p_class_id is null or sa.class_id = p_class_id)
        and saa.status <> 'cancelled'
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.qb_guardian_children() from public, anon;
grant execute on function public.qb_guardian_children() to authenticated;
revoke all on function public.qb_guardian_request_link(text, boolean, boolean) from public, anon;
grant execute on function public.qb_guardian_request_link(text, boolean, boolean) to authenticated;
revoke all on function public.qb_eligible_subjects_for_learner(uuid) from public, anon;
grant execute on function public.qb_eligible_subjects_for_learner(uuid) to authenticated;
revoke all on function public.qb_publish_scheduled_batch(jsonb) from public, anon;
grant execute on function public.qb_publish_scheduled_batch(jsonb) to authenticated;
revoke all on function public.qb_manage_scheduled_assignment(text, uuid, text) from public, anon;
grant execute on function public.qb_manage_scheduled_assignment(text, uuid, text) to authenticated;
revoke all on function public.qb_learner_learning_plan(text) from public, anon;
grant execute on function public.qb_learner_learning_plan(text) to authenticated;
revoke all on function public.qb_start_scheduled_attempt(uuid, text) from public, anon;
grant execute on function public.qb_start_scheduled_attempt(uuid, text) to authenticated;
revoke all on function public.qb_finalize_scheduled_attempt(uuid) from public, anon;
grant execute on function public.qb_finalize_scheduled_attempt(uuid) to authenticated;
revoke all on function public.qb_reward_decide(uuid, text, text) from public, anon;
grant execute on function public.qb_reward_decide(uuid, text, text) to authenticated;
revoke all on function public.qb_record_learning_heartbeat(uuid, uuid, uuid, text, text, integer, boolean) from public, anon;
grant execute on function public.qb_record_learning_heartbeat(uuid, uuid, uuid, text, text, integer, boolean) to authenticated;
revoke all on function public.qb_upsert_learning_goal(uuid, text, integer, integer[], text) from public, anon;
grant execute on function public.qb_upsert_learning_goal(uuid, text, integer, integer[], text) to authenticated;
revoke all on function public.qb_parent_learning_intelligence(uuid, date, date, text) from public, anon;
grant execute on function public.qb_parent_learning_intelligence(uuid, date, date, text) to authenticated;
revoke all on function public.qb_teacher_scheduled_analytics(uuid) from public, anon;
grant execute on function public.qb_teacher_scheduled_analytics(uuid) to authenticated;
