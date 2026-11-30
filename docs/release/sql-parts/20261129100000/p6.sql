create or replace function public.qb_publish_scheduled_batch(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(p_payload->>'owner_role', 'parent_guardian');
  v_origin text := case when v_role = 'teacher' then 'school' else 'home' end;
  v_tz text := coalesce(nullif(p_payload->>'timezone', ''), 'Africa/Accra');
  v_idem text := nullif(trim(coalesce(p_payload->>'idempotency_key', '')), '');
  v_rec_type text := coalesce(nullif(p_payload->>'recurrence_type', ''), 'once');
  v_rec_days integer[] := coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'recurrence_days', '[]'::jsonb))::integer), '{}');
  v_start_date date := (p_payload->>'start_date')::date;
  v_end_date date := coalesce((p_payload->>'end_date')::date, (p_payload->>'start_date')::date);
  v_series public.scheduled_assignment_series;
  v_item jsonb;
  v_dates date[];
  v_date date;
  v_student_ids uuid[];
  v_sid uuid;
  v_grade text;
  v_subj public.curriculum_nodes;
  v_qcount integer;
  v_avail integer;
  v_diff text;
  v_topic_ids uuid[];
  v_class_id uuid;
  v_created_ids uuid[] := '{}';
  v_alloc_count integer := 0;
  v_teacher_cash boolean := false;
  v_inst jsonb;
begin
  if v_uid is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if v_role not in ('parent_guardian', 'teacher') then raise exception 'QB_FORBIDDEN' using errcode = '42501'; end if;
  if v_start_date is null or v_end_date < v_start_date or (v_end_date - v_start_date) > 60 then
    raise exception 'QB_INVALID_SCHEDULE_RANGE';
  end if;

  if v_idem is not null then
    select * into v_series from public.scheduled_assignment_series where owner_user_id = v_uid and idempotency_key = v_idem;
    if v_series.id is not null then
      return jsonb_build_object(
        'idempotent_replay', true, 'series_id', v_series.id,
        'assignment_ids', coalesce((select jsonb_agg(id) from public.scheduled_assignments where series_id = v_series.id), '[]'::jsonb)
      );
    end if;
  end if;

  v_dates := quizbox_core.build_scheduled_dates(v_rec_type, v_rec_days, v_start_date, v_end_date);
  if cardinality(v_dates) = 0 then raise exception 'QB_NO_DATES_MATCH_RECURRENCE'; end if;
  if cardinality(v_dates) > 31 then raise exception 'QB_RECURRENCE_LIMIT_EXCEEDED'; end if;

  insert into public.scheduled_assignment_series(
    owner_user_id, owner_role, origin, tenant_id, title, timezone, recurrence_type, recurrence_days, start_date, end_date, idempotency_key
  ) values (
    v_uid, v_role, v_origin, public.qb_public_tenant_id(), coalesce(nullif(p_payload->>'title', ''), 'Scheduled Learning Plan'),
    v_tz, v_rec_type, v_rec_days, v_start_date, v_end_date, v_idem
  ) returning * into v_series;

  v_teacher_cash := coalesce(quizbox_core.flag('flags.teacher_cash_rewards'), false);

  for v_item in select * from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb)) loop
    v_class_id := nullif(v_item->>'class_id', '')::uuid;
    v_student_ids := array(select jsonb_array_elements_text(coalesce(v_item->'student_user_ids', '[]'::jsonb))::uuid);
    if v_role = 'teacher' and v_class_id is not null and cardinality(v_student_ids) = 0 then
      select array_agg(cm.student_user_id) into v_student_ids from public.class_memberships cm where cm.class_id = v_class_id and cm.status = 'active';
    end if;
    if cardinality(coalesce(v_student_ids, '{}')) = 0 then raise exception 'QB_NO_RECIPIENTS'; end if;

    for v_sid in select unnest(v_student_ids) loop
      if v_role = 'parent_guardian' then
        if not quizbox_core.relationship_allows(v_uid, v_sid, 'can_view_progress') then raise exception 'QB_FORBIDDEN' using errcode = '42501'; end if;
      elsif not exists (
        select 1 from public.class_memberships cm join public.classes c on c.id = cm.class_id
        join public.teacher_profiles tp on (tp.id = c.primary_teacher_id or tp.id = c.teacher_id)
        where cm.student_user_id = v_sid and cm.status = 'active' and tp.user_id = v_uid and (v_class_id is null or c.id = v_class_id)
      ) then
        raise exception 'QB_FORBIDDEN' using errcode = '42501';
      end if;
    end loop;

    select * into v_subj from public.curriculum_nodes where id = (v_item->>'subject_node_id')::uuid and node_type = 'subject';
    if v_subj.id is null then raise exception 'QB_SUBJECT_NOT_FOUND'; end if;
    v_qcount := coalesce((v_item->>'question_count')::integer, 20);
    if v_qcount < 1 or v_qcount > 100 then raise exception 'QB_INVALID_QUESTION_COUNT'; end if;

    v_diff := coalesce(nullif(v_item->>'difficulty', ''), 'mixed');
    v_topic_ids := coalesce(array(select jsonb_array_elements_text(coalesce(v_item->'topic_node_ids', '[]'::jsonb))::uuid), '{}');
    v_grade := upper(coalesce(nullif(v_subj.canonical_grade_code, ''), nullif(v_subj.grade_code, ''), 'B7'));

    create temporary table qb_sched_pool on commit drop as
    with recursive down(id, topic_id, node_type, depth) as (
      select n.id, null::uuid, n.node_type, 0 from public.curriculum_nodes n where n.id = v_subj.id
      union all
      select c.id, case when c.node_type = 'sub_strand' then c.id else d.topic_id end, c.node_type, d.depth + 1
      from down d join public.curriculum_nodes c on c.parent_id = d.id where c.is_active and d.depth < 8
    )
    select distinct on (q.id) q.id as question_id, q.version, d.topic_id
    from down d join public.questions q on q.curriculum_node_id = d.id
    where d.node_type = 'learning_indicator' and q.status::text = 'active'
      and lower(coalesce(q.validation_status, '')) in ('approved', 'validated') and public.qb_question_is_available(q)
      and coalesce(q.source_type, '') not like 'DEV\_%'
      and (cardinality(v_topic_ids) = 0 or d.topic_id = any(v_topic_ids))
      and (v_diff = 'mixed' or lower(coalesce(q.difficulty_code, q.difficulty_label, '')) = lower(v_diff));

    select count(*) into v_avail from qb_sched_pool;
    if v_avail < v_qcount then drop table if exists qb_sched_pool; raise exception 'QB_INSUFFICIENT_QUESTIONS'; end if;

    for v_date in select unnest(v_dates) loop
      v_inst := quizbox_core.publish_scheduled_date_instance(
        v_uid, v_role, v_origin, v_series.id, v_tz, v_date, v_class_id, v_subj, v_grade, v_qcount, v_diff, v_topic_ids,
        (v_item->>'target_score_pct')::numeric, coalesce(nullif(v_item->>'late_policy', ''), 'no_late_reward'),
        v_item->>'title', v_item->'reward', v_student_ids, v_teacher_cash
      );
      v_created_ids := array_append(v_created_ids, (v_inst->>'assignment_id')::uuid);
      v_alloc_count := v_alloc_count + coalesce((v_inst->>'allocations')::integer, 0);
    end loop;
    drop table if exists qb_sched_pool;
  end loop;

  return jsonb_build_object(
    'idempotent_replay', false, 'series_id', v_series.id,
    'assignment_ids', to_jsonb(v_created_ids), 'allocations_created', v_alloc_count
  );
end $$;
