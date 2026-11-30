-- 17. Parent Learning Intelligence & Teacher Scheduled Analytics RPCs -----------------------------
create or replace function public.qb_parent_learning_intelligence(
  p_student_user_id uuid,
  p_start_date date,
  p_end_date date,
  p_timezone text default 'Africa/Accra'
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tz text := coalesce(nullif(p_timezone, ''), 'Africa/Accra');
  v_start_ts timestamptz := (p_start_date::text || ' 00:00:00')::timestamp at time zone v_tz;
  v_end_ts timestamptz := ((p_end_date + 1)::text || ' 00:00:00')::timestamp at time zone v_tz;
  v_span integer := greatest(1, (p_end_date - p_start_date) + 1);
  v_prev_start date := p_start_date - v_span;
  v_prev_end date := p_start_date - 1;
  v_prev_start_ts timestamptz := (v_prev_start::text || ' 00:00:00')::timestamp at time zone v_tz;
  v_prev_end_ts timestamptz := ((v_prev_end + 1)::text || ' 00:00:00')::timestamp at time zone v_tz;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if not (v_uid = p_student_user_id or public.qb_is_platform_admin() or quizbox_core.relationship_allows(v_uid, p_student_user_id, 'can_view_progress')) then
    raise exception 'QB_FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'data_as_of', now(),
    'timezone', v_tz,
    'period', jsonb_build_object('start_date', p_start_date, 'end_date', p_end_date, 'prev_start_date', v_prev_start, 'prev_end_date', v_prev_end),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'allocation_id', saa.id,
        'scheduled_assignment_id', sa.id,
        'origin', sa.origin,
        'subject_code', sa.subject_code,
        'subject_name', sa.subject_name,
        'title', sa.title,
        'local_date', sa.local_date,
        'question_count', sa.question_count,
        'target_score_pct', sa.target_score_pct,
        'status', saa.status,
        'available_at', saa.available_at,
        'due_at', saa.due_at,
        'completed_at', saa.completed_at,
        'completed_late', saa.completed_late,
        'first_score_pct', saa.first_score_pct,
        'first_correct', saa.first_correct,
        'first_total', saa.first_total,
        'target_met', saa.target_met
      ) order by sa.local_date asc)
      from public.scheduled_assignment_allocations saa
      join public.scheduled_assignments sa on sa.id = saa.scheduled_assignment_id
      where saa.student_user_id = p_student_user_id
        and saa.status <> 'cancelled'
        and sa.status <> 'cancelled'
        and sa.local_date between p_start_date and p_end_date
    ), '[]'::jsonb),
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'attempt_id', at.id,
        'assessment_id', at.assessment_id,
        'scheduled_assignment_id', at.scheduled_assignment_id,
        'subject_code', a.subject_code,
        'subject_name', a.subject_name,
        'submitted_at', at.submitted_at,
        'score', at.score,
        'total_marks', at.total_marks,
        'percentage', at.percentage,
        'correct_count', at.correct_count,
        'incorrect_count', at.incorrect_count,
        'unanswered_count', at.unanswered_count,
        'is_first_for_allocation', (saa.first_attempt_id = at.id or at.scheduled_assignment_id is null),
        'in_current_period', (at.submitted_at >= v_start_ts and at.submitted_at < v_end_ts)
      ) order by at.submitted_at desc)
      from public.attempts at
      join public.assessments a on a.id = at.assessment_id
      left join public.scheduled_assignment_allocations saa on saa.id = at.allocation_id
      where at.student_user_id = p_student_user_id
        and at.status in ('submitted', 'expired')
        and at.submitted_at >= v_prev_start_ts
        and at.submitted_at < v_end_ts
    ), '[]'::jsonb),
    'topics', coalesce((
      select jsonb_agg(to_jsonb(t_row))
      from (
        select
          coalesce(t.id, q.curriculum_node_id) as topic_id,
          coalesce(t.title, cn.title, 'General') as topic_title,
          coalesce(cn.subject_code, 'general') as subject_code,
          sum(case when le.is_correct then 1 else 0 end)::integer as correct,
          count(*)::integer as total,
          count(distinct le.question_id)::integer as distinct_questions,
          max(le.occurred_at) as last_practised_at
        from public.learning_events le
        join public.questions q on q.id = le.question_id
        left join public.curriculum_nodes cn on cn.id = le.curriculum_node_id
        left join public.curriculum_nodes t on t.id = cn.parent_id and t.node_type = 'sub_strand'
        where le.student_user_id = p_student_user_id
          and le.occurred_at >= v_start_ts
          and le.occurred_at < v_end_ts
        group by coalesce(t.id, q.curriculum_node_id), coalesce(t.title, cn.title, 'General'), coalesce(cn.subject_code, 'general')
      ) t_row
    ), '[]'::jsonb),
    'active_intervals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'interval_start', i.interval_start,
        'interval_end', i.interval_end,
        'active_seconds', i.active_seconds,
        'local_date', (i.interval_start at time zone v_tz)::date,
        'subject_code', ls.subject_code,
        'origin', ls.origin
      ) order by i.interval_start asc)
      from public.learning_activity_intervals i
      join public.learning_sessions ls on ls.id = i.session_id
      where i.student_user_id = p_student_user_id
        and i.interval_start >= v_start_ts
        and i.interval_start < v_end_ts
    ), '[]'::jsonb),
    'rewards', jsonb_build_object(
      'promised', coalesce((
        select jsonb_agg(jsonb_build_object(
          'rule_id', rr.id,
          'scheduled_assignment_id', rr.scheduled_assignment_id,
          'subject_name', sa.subject_name,
          'local_date', sa.local_date,
          'reward_type', rr.reward_type,
          'currency_code', rr.currency_code,
          'amount_minor', rr.amount_minor,
          'noncash_label', rr.noncash_label,
          'min_score_pct', rr.min_score_pct
        ))
        from public.reward_rules rr
        join public.scheduled_assignments sa on sa.id = rr.scheduled_assignment_id
        join public.scheduled_assignment_allocations saa on saa.scheduled_assignment_id = sa.id
        where saa.student_user_id = p_student_user_id
          and sa.origin = 'home'
          and rr.issuer_user_id = v_uid
          and rr.status = 'promised'
          and saa.status <> 'cancelled'
          and sa.local_date between p_start_date and p_end_date
      ), '[]'::jsonb),
      'ledger', coalesce((
        select jsonb_agg(jsonb_build_object(
          'ledger_id', rl.id,
          'scheduled_assignment_id', rl.scheduled_assignment_id,
          'subject_name', sa.subject_name,
          'title', sa.title,
          'reward_type', rl.reward_type,
          'currency_code', rl.currency_code,
          'amount_minor', rl.amount_minor,
          'noncash_label', rl.noncash_label,
          'status', rl.status,
          'earned_at', rl.earned_at,
          'approved_at', rl.approved_at,
          'fulfilled_at', rl.fulfilled_at
        ) order by rl.earned_at desc)
        from public.reward_ledger rl
        join public.scheduled_assignments sa on sa.id = rl.scheduled_assignment_id
        where rl.student_user_id = p_student_user_id
          and rl.issuer_user_id = v_uid
      ), '[]'::jsonb)
    ),
    'goals', coalesce((
      select jsonb_agg(to_jsonb(lg))
      from public.learning_goals lg
      where lg.student_user_id = p_student_user_id and lg.status = 'active'
    ), '[]'::jsonb)
  );
end $$;
