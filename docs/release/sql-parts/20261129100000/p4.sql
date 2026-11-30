-- 10. Eligible Subjects & Question Availability for a Learner -----------------------------------
create or replace function public.qb_eligible_subjects_for_learner(p_student_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  sp public.student_profiles;
  g text;
  m uuid;
  v_allowed boolean := false;
begin
  if auth.uid() is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;

  v_allowed := (
    p_student_user_id = auth.uid()
    or public.qb_is_platform_admin()
    or quizbox_core.relationship_allows(auth.uid(), p_student_user_id, 'can_view_progress')
    or exists (
      select 1 from public.class_memberships cm
      join public.classes c on c.id = cm.class_id
      join public.teacher_profiles tp on (tp.id = c.primary_teacher_id or tp.id = c.teacher_id)
      where cm.student_user_id = p_student_user_id and cm.status = 'active' and tp.user_id = auth.uid()
    )
  );
  if not v_allowed then raise exception 'QB_FORBIDDEN' using errcode = '42501'; end if;

  select * into sp from public.student_profiles where user_id = p_student_user_id;
  if sp.id is null then raise exception 'QB_STUDENT_REQUIRED'; end if;

  g := upper(coalesce(nullif(sp.grade_code, ''), sp.grade::text));
  select default_market_id into m from public.profiles where id = p_student_user_id;

  return jsonb_build_object(
    'student_user_id', p_student_user_id,
    'grade_code', g,
    'subjects', coalesce((
      with recursive down(id, subject_id, topic_id, node_type, depth) as (
        select n.id, n.id, null::uuid, n.node_type, 0
        from public.curriculum_nodes n
        join public.market_curricula mc on mc.curriculum_id = n.curriculum_id and mc.active
        where n.is_active and n.node_type = 'subject'
          and upper(coalesce(n.canonical_grade_code, n.grade_code)) = g
          and (m is null or mc.market_id = m)
        union all
        select c.id, d.subject_id,
               case when c.node_type = 'sub_strand' then c.id else d.topic_id end,
               c.node_type, d.depth + 1
        from down d
        join public.curriculum_nodes c on c.parent_id = d.id
        where c.is_active and d.depth < 8
      ),
      avail as (
        select d.subject_id, d.topic_id, count(distinct q.id)::integer as n
        from down d
        join public.questions q on q.curriculum_node_id = d.id
        where d.node_type = 'learning_indicator'
          and q.status::text = 'active'
          and lower(coalesce(q.validation_status, '')) in ('approved', 'validated')
          and public.qb_question_is_available(q)
          and coalesce(q.source_type, '') not like 'DEV\_%'
        group by d.subject_id, d.topic_id
      ),
      subj_totals as (
        select s.id, s.curriculum_id, s.title, coalesce(s.subject_code, s.title) as subject_code,
               sum(a.n)::integer as available_count,
               coalesce(jsonb_agg(
                 jsonb_build_object('id', t.id, 'title', t.title, 'available', a.n)
                 order by t.sort_order, t.title
               ) filter (where t.id is not null), '[]'::jsonb) as topics
        from avail a
        join public.curriculum_nodes s on s.id = a.subject_id
        left join public.curriculum_nodes t on t.id = a.topic_id
        group by s.id, s.curriculum_id, s.title, coalesce(s.subject_code, s.title)
      )
      select jsonb_agg(jsonb_build_object(
        'subject_node_id', id,
        'curriculum_id', curriculum_id,
        'subject_name', title,
        'subject_code', subject_code,
        'available_count', available_count,
        'topics', topics
      ) order by title) from subj_totals
    ), '[]'::jsonb)
  );
end $$;

-- 11. Publish Scheduled Batch (Parent or Teacher, Idempotent, Frozen Snapshot) -----------------
create or replace function quizbox_core.build_scheduled_dates(
  p_rec_type text,
  p_rec_days integer[],
  p_start date,
  p_end date
) returns date[] language plpgsql immutable set search_path = '' as $$
declare
  v_dates date[] := '{}';
  v_date date := p_start;
  v_dow integer;
begin
  while v_date <= p_end loop
    v_dow := extract(isodow from v_date)::integer;
    if p_rec_type = 'once' and v_date = p_start then
      v_dates := array_append(v_dates, v_date);
    elsif p_rec_type = 'weekdays' and v_dow between 1 and 5 then
      v_dates := array_append(v_dates, v_date);
    elsif p_rec_type = 'custom_days' and v_dow = any(p_rec_days) then
      v_dates := array_append(v_dates, v_date);
    end if;
    v_date := v_date + 1;
  end loop;
  return v_dates;
end $$;
