create policy scheduled_allocations_read on public.scheduled_assignment_allocations for select to authenticated
  using (
    student_user_id = auth.uid()
    or public.qb_is_platform_admin()
    or exists (
      select 1 from public.scheduled_assignments sa
      where sa.id = scheduled_assignment_id and sa.owner_user_id = auth.uid()
    )
    or quizbox_core.relationship_allows(auth.uid(), student_user_id, 'can_view_progress')
  );

drop policy if exists learning_goals_read on public.learning_goals;
create policy learning_goals_read on public.learning_goals for select to authenticated
  using (
    owner_user_id = auth.uid()
    or student_user_id = auth.uid()
    or quizbox_core.relationship_allows(auth.uid(), student_user_id, 'can_view_progress')
  );

drop policy if exists learning_sessions_read on public.learning_sessions;
create policy learning_sessions_read on public.learning_sessions for select to authenticated
  using (
    student_user_id = auth.uid()
    or quizbox_core.relationship_allows(auth.uid(), student_user_id, 'can_view_progress')
  );

drop policy if exists learning_intervals_read on public.learning_activity_intervals;
create policy learning_intervals_read on public.learning_activity_intervals for select to authenticated
  using (
    student_user_id = auth.uid()
    or quizbox_core.relationship_allows(auth.uid(), student_user_id, 'can_view_progress')
  );

drop policy if exists reward_rules_read on public.reward_rules;
create policy reward_rules_read on public.reward_rules for select to authenticated
  using (
    issuer_user_id = auth.uid()
    or exists (
      select 1 from public.scheduled_assignment_allocations saa
      where saa.scheduled_assignment_id = reward_rules.scheduled_assignment_id
        and saa.student_user_id = auth.uid()
        and saa.status <> 'cancelled'
    )
  );

drop policy if exists reward_ledger_read on public.reward_ledger;
create policy reward_ledger_read on public.reward_ledger for select to authenticated
  using (
    issuer_user_id = auth.uid()
    or student_user_id = auth.uid()
  );

drop policy if exists reward_ledger_events_read on public.reward_ledger_events;
create policy reward_ledger_events_read on public.reward_ledger_events for select to authenticated
  using (
    exists (
      select 1 from public.reward_ledger rl
      where rl.id = reward_ledger_id and (rl.issuer_user_id = auth.uid() or rl.student_user_id = auth.uid())
    )
  );

grant select, insert, update, delete on public.assignment_templates, public.scheduled_assignment_series to authenticated;
grant select on public.scheduled_assignments, public.scheduled_assignment_allocations, public.learning_goals,
  public.learning_sessions, public.learning_activity_intervals, public.reward_rules, public.reward_ledger, public.reward_ledger_events to authenticated;

-- 8. Update Assessment Access Helper ------------------------------------------------------------
-- Ensure SCHEDULED_ASSIGNMENT assessments are accessible ONLY to their allocated learners or owner/admin.
create or replace function public.qb_can_access_learning_assessment(p_assessment_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
select auth.uid() is not null and exists (
  select 1 from public.assessments a where a.id = p_assessment_id
    and (a.tenant_id = public.qb_public_tenant_id() or public.qb_is_tenant_member(a.tenant_id) or public.qb_is_platform_admin())
    and (
      public.qb_is_platform_admin()
      or a.owner_user_id = auth.uid()
      or (not exists(select 1 from public.assignments x where x.assessment_id = a.id)
          and coalesce(a.reference_type, '') not in ('ASSIGNMENT', 'SCHEDULED_ASSIGNMENT'))
      or exists(
        select 1 from public.assignments x join public.class_memberships m on m.class_id = x.class_id
        where x.assessment_id = a.id and x.status = 'published' and m.student_user_id = auth.uid() and m.status = 'active'
          and (x.recipient_mode = 'class' or exists(select 1 from public.assignment_targets t where t.assignment_id = x.id and t.membership_id = m.id and t.status = 'active'))
      )
      or exists(
        select 1 from public.scheduled_assignments sa
        join public.scheduled_assignment_allocations saa on saa.scheduled_assignment_id = sa.id
        where sa.assessment_id = a.id
          and sa.status = 'published'
          and saa.student_user_id = auth.uid()
          and saa.status <> 'cancelled'
      )
    )
);
$$;

-- 9. Guardian Children & Linking RPCs -----------------------------------------------------------
create or replace function public.qb_guardian_children()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'relationship_id', r.id,
      'student_user_id', p.id,
      'student_id', sp.id,
      'full_name', p.full_name,
      'email', p.email,
      'grade', sp.grade::text,
      'grade_code', upper(coalesce(nullif(sp.grade_code, ''), sp.grade::text)),
      'education_level', sp.education_level,
      'school_name', p.school_name,
      'timezone', coalesce(p.timezone, 'Africa/Accra'),
      'can_fund', r.can_fund,
      'can_view_progress', r.can_view_progress,
      'can_manage_account', r.can_manage_account
    ) order by p.full_name)
    from public.account_relationships r
    join public.profiles p on p.id = r.target_user_id
    join public.student_profiles sp on sp.user_id = p.id
    where r.source_user_id = auth.uid()
      and r.relationship_type = 'guardian'
      and r.status = 'active'
      and r.valid_from <= now()
      and (r.valid_until is null or r.valid_until > now())
      and r.consent_status in ('granted', 'not_required')
      and r.can_view_progress = true
  ), '[]'::jsonb);
end $$;

create or replace function public.qb_guardian_request_link(
  p_identifier text,
  p_can_fund boolean default true,
  p_can_view_progress boolean default true
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_rel public.account_relationships;
  v_need_consent boolean;
begin
  if auth.uid() is null then raise exception 'QB_AUTHENTICATION_REQUIRED' using errcode = '42501'; end if;
  if length(trim(coalesce(p_identifier, ''))) < 3 then raise exception 'QB_INVALID_TARGET'; end if;

  select p.* into v_target
  from public.profiles p
  join public.student_profiles sp on sp.user_id = p.id
  where lower(p.email) = lower(trim(p_identifier))
  limit 1;

  if v_target.id is null or v_target.id = auth.uid() then
    raise exception 'QB_INVALID_TARGET';
  end if;

  v_need_consent := quizbox_core.flag('flags.guardian_consent_required');

  insert into public.account_relationships(
    source_user_id, target_user_id, relationship_type, status,
    can_fund, can_view_progress, can_manage_account, consent_status, created_by
  ) values (
    auth.uid(), v_target.id, 'guardian', 'pending_verification',
    coalesce(p_can_fund, true), coalesce(p_can_view_progress, true), false,
    case when v_need_consent then 'pending' else 'not_required' end,
    auth.uid()
  )
  on conflict (source_user_id, target_user_id, relationship_type) where status <> 'revoked'
  do update set updated_at = now()
  returning * into v_rel;

  perform quizbox_core.audit('relationship.request', 'account_relationships', v_rel.id, jsonb_build_object('type', 'guardian'));
  return to_jsonb(v_rel);
end $$;
