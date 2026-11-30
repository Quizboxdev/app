create or replace function quizbox_core.publish_scheduled_date_instance(
  p_uid uuid,
  p_role text,
  p_origin text,
  p_series_id uuid,
  p_tz text,
  p_date date,
  p_class_id uuid,
  p_subj public.curriculum_nodes,
  p_grade text,
  p_qcount integer,
  p_diff text,
  p_topic_ids uuid[],
  p_target numeric,
  p_late_policy text,
  p_title text,
  p_reward jsonb,
  p_student_ids uuid[],
  p_teacher_cash boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_avail_at timestamptz := ((p_date::text || ' 00:00:00')::timestamp at time zone p_tz);
  v_due_at timestamptz := (((p_date + 1)::text || ' 00:00:00')::timestamp at time zone p_tz);
  v_assess public.assessments;
  v_sa public.scheduled_assignments;
  v_sp public.student_profiles;
  v_sid uuid;
  v_alloc_count integer := 0;
  v_reward_type text;
  v_amount_minor bigint;
  v_noncash text;
begin
  insert into public.assessments(
    assessment_type, owner_role, owner_user_id, subject_code, subject_name,
    grade, grade_code, question_count, difficulty, time_limit_minutes,
    max_attempts, allow_resume, auto_submit, pass_percent, opens_at, expires_at,
    instructions, tenant_id, reference_type
  ) values (
    'PRACTICE',
    case when p_role = 'teacher' then 'teacher'::public.qb_role else 'sponsor'::public.qb_role end,
    p_uid, coalesce(p_subj.subject_code, p_subj.title), p_subj.title,
    case when exists (select 1 from pg_catalog.pg_enum e where e.enumtypid = 'public.qb_grade'::regtype and e.enumlabel = p_grade)
         then p_grade::public.qb_grade else 'B7'::public.qb_grade end,
    p_grade, p_qcount, p_diff, greatest(10, p_qcount * 2),
    case when p_role = 'teacher' then 1 else 3 end, true, true, coalesce(p_target, 50),
    v_avail_at, case when p_late_policy = 'block_late' then v_due_at else null end,
    coalesce(nullif(p_title, ''), p_subj.title || ' · ' || to_char(p_date, 'Dy, DD Mon')),
    public.qb_public_tenant_id(), 'SCHEDULED_ASSIGNMENT'
  ) returning * into v_assess;

  insert into public.assessment_questions(
    assessment_id, question_id, question_order, question_text_snapshot,
    option_a_snapshot, option_b_snapshot, option_c_snapshot, option_d_snapshot,
    correct_answer_snapshot, marks_snapshot, question_content_snapshot,
    answer_type_snapshot, answer_spec_snapshot
  )
  select v_assess.id, q.id, row_number() over (),
    q.question_text, q.option_a, q.option_b, q.option_c, q.option_d,
    q.correct_answer, coalesce(q.marks, 1), q.question_content,
    coalesce(q.answer_type, 'multiple_choice'), q.answer_spec
  from (select question_id from qb_sched_pool order by random() limit p_qcount) pick
  join public.questions q on q.id = pick.question_id;

  insert into public.scheduled_assignments(
    series_id, owner_user_id, owner_role, origin, tenant_id, class_id, assessment_id,
    curriculum_id, subject_node_id, subject_code, subject_name, grade_code, title,
    local_date, timezone, available_at, due_at, question_count, selection_mode,
    difficulty, topic_node_ids, target_score_pct, late_policy, status, frozen_at
  ) values (
    p_series_id, p_uid, p_role, p_origin, public.qb_public_tenant_id(), p_class_id, v_assess.id,
    p_subj.curriculum_id, p_subj.id, coalesce(p_subj.subject_code, p_subj.title), p_subj.title,
    p_grade, coalesce(nullif(p_title, ''), p_subj.title || ' Practice'),
    p_date, p_tz, v_avail_at, v_due_at, p_qcount,
    case when cardinality(p_topic_ids) > 0 then 'targeted' when p_role = 'teacher' then 'class_common' else 'general' end,
    p_diff, p_topic_ids, p_target, p_late_policy, 'published', now()
  ) returning * into v_sa;

  if p_reward is not null and jsonb_typeof(p_reward) = 'object' and (p_reward->>'reward_type') is not null then
    v_reward_type := p_reward->>'reward_type';
    v_amount_minor := coalesce((p_reward->>'amount_minor')::bigint, 0);
    v_noncash := nullif(trim(coalesce(p_reward->>'noncash_label', '')), '');
    if v_reward_type = 'cash' and p_role = 'teacher' and not p_teacher_cash then
      raise exception 'QB_TEACHER_CASH_REWARD_DISABLED';
    end if;
    insert into public.reward_rules(
      issuer_user_id, issuer_role, scheduled_assignment_id, reward_type,
      currency_code, amount_minor, noncash_label, min_score_pct, eligibility_policy
    ) values (
      p_uid, p_role, v_sa.id, v_reward_type, coalesce(nullif(p_reward->>'currency_code', ''), 'GHS'),
      v_amount_minor, v_noncash, coalesce((p_reward->>'min_score_pct')::numeric, p_target, 80),
      coalesce(nullif(p_reward->>'eligibility_policy', ''), 'first_on_time')
    );
  end if;

  for v_sid in select unnest(p_student_ids) loop
    select * into v_sp from public.student_profiles where user_id = v_sid;
    insert into public.scheduled_assignment_allocations(
      scheduled_assignment_id, student_id, student_user_id, class_id, origin, status, available_at, due_at
    ) values (
      v_sa.id, v_sp.id, v_sid, p_class_id, p_origin,
      case when v_avail_at <= now() then 'available' else 'scheduled' end, v_avail_at, v_due_at
    );
    v_alloc_count := v_alloc_count + 1;

    insert into public.notifications(recipient_user_id, recipient_role, type, title, message, entity_type, entity_id)
    values (
      v_sid, 'student'::public.qb_role, 'assignment', 'New learning scheduled: ' || p_subj.title,
      p_qcount || ' questions scheduled for ' || to_char(p_date, 'Dy, DD Mon'), 'scheduled_assignment', v_sa.id
    );
  end loop;

  return jsonb_build_object('assignment_id', v_sa.id, 'allocations', v_alloc_count);
end $$;
