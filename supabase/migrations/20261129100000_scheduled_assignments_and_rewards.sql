-- Scheduled Assignments, Parent Learning Intelligence, Teacher Engagement & Reward Ledger
-- Additive migration; preserves all existing QuizBox tables, RPCs and workflows.

begin;

-- 1. Profile timezone & feature flags ------------------------------------------------------------
alter table public.profiles
  add column if not exists timezone text not null default 'Africa/Accra';

insert into public.platform_settings(scope_type, scope_id, key, value, description)
values
  ('global', null, 'flags.scheduled_assignments', 'true'::jsonb, 'Enable Scheduled Assignments & Learning Intelligence'),
  ('global', null, 'flags.teacher_cash_rewards', 'false'::jsonb, 'Allow teacher cash reward promises (disabled by default)')
on conflict do nothing;

-- 2. Assignment Templates (system packages + user-saved plans) ----------------------------------
create table if not exists public.assignment_templates (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid references public.profiles(id) on delete cascade,
  is_system boolean not null default false,
  package_key text unique,
  name text not null,
  description text not null default '',
  question_count integer not null default 20 check (question_count between 1 and 100),
  target_score_pct numeric(5,2) check (target_score_pct is null or (target_score_pct >= 0 and target_score_pct <= 100)),
  is_multi_subject boolean not null default false,
  grade_codes text[] not null default '{}',
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.assignment_templates(is_system, package_key, name, description, question_count, target_score_pct, is_multi_subject, grade_codes, config)
values
  (true, 'quick_brain_boost', 'Quick Brain Boost', 'Short 10-question practice to build daily momentum.', 10, 80, false, '{}', '{"selection_mode":"general"}'::jsonb),
  (true, 'daily_practice', 'Daily Practice', 'Balanced 20-question practice across the subject.', 20, 80, false, '{}', '{"selection_mode":"general"}'::jsonb),
  (true, 'subject_mastery', 'Subject Mastery', 'Deeper 30-question session for steady confidence.', 30, 80, false, '{}', '{"selection_mode":"general"}'::jsonb),
  (true, 'intensive_revision', 'Intensive Revision', 'Extended 50-question revision set.', 50, 80, false, '{}', '{"selection_mode":"general"}'::jsonb),
  (true, 'vacation_mastery', 'Vacation Mastery', 'Multi-subject daily plan (20 questions per subject) to stay sharp.', 20, 75, true, '{}', '{"selection_mode":"general"}'::jsonb),
  (true, 'bece_preparation', 'BECE Preparation', 'Focused 30-question exam readiness practice for JHS learners.', 30, 80, false, array['B7','B8','B9','JHS1','JHS2','JHS3'], '{"selection_mode":"general"}'::jsonb)
on conflict (package_key) do nothing;

-- 3. Scheduled Assignment Series & Instances ----------------------------------------------------
create table if not exists public.scheduled_assignment_series (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  owner_role text not null check (owner_role in ('parent_guardian', 'teacher')),
  origin text not null check (origin in ('home', 'school')),
  tenant_id uuid,
  title text not null,
  timezone text not null default 'Africa/Accra',
  recurrence_type text not null default 'once' check (recurrence_type in ('once', 'weekdays', 'custom_days')),
  recurrence_days integer[] not null default '{}',
  start_date date not null,
  end_date date not null,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  revision integer not null default 1,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create unique index if not exists scheduled_series_owner_idem_idx
  on public.scheduled_assignment_series(owner_user_id, idempotency_key)
  where idempotency_key is not null;

create table if not exists public.scheduled_assignments (
  id uuid primary key default gen_random_uuid(),
  series_id uuid references public.scheduled_assignment_series(id) on delete set null,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  owner_role text not null check (owner_role in ('parent_guardian', 'teacher')),
  origin text not null check (origin in ('home', 'school')),
  tenant_id uuid,
  class_id uuid references public.classes(id) on delete set null,
  assessment_id uuid references public.assessments(id) on delete restrict,
  curriculum_id uuid references public.curricula(id) on delete restrict,
  subject_node_id uuid references public.curriculum_nodes(id) on delete restrict,
  subject_code text not null,
  subject_name text not null,
  grade_code text not null,
  title text not null,
  local_date date not null,
  timezone text not null default 'Africa/Accra',
  available_at timestamptz not null,
  due_at timestamptz not null,
  question_count integer not null check (question_count between 1 and 100),
  selection_mode text not null default 'general' check (selection_mode in ('general', 'targeted', 'class_common')),
  difficulty text not null default 'mixed' check (difficulty in ('mixed', 'easy', 'medium', 'hard')),
  topic_node_ids uuid[] not null default '{}',
  target_score_pct numeric(5,2) check (target_score_pct is null or (target_score_pct >= 0 and target_score_pct <= 100)),
  late_policy text not null default 'no_late_reward' check (late_policy in ('allow_late', 'no_late_reward', 'block_late')),
  status text not null default 'published' check (status in ('draft', 'published', 'paused', 'cancelled')),
  frozen_at timestamptz,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_at > available_at)
);

create unique index if not exists scheduled_assignments_owner_idem_idx
  on public.scheduled_assignments(owner_user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists scheduled_assignments_owner_date_idx
  on public.scheduled_assignments(owner_user_id, local_date, status);

create index if not exists scheduled_assignments_assessment_idx
  on public.scheduled_assignments(assessment_id)
  where assessment_id is not null;

-- 4. Recipient Allocations ----------------------------------------------------------------------
create table if not exists public.scheduled_assignment_allocations (
  id uuid primary key default gen_random_uuid(),
  scheduled_assignment_id uuid not null references public.scheduled_assignments(id) on delete cascade,
  student_id uuid not null references public.student_profiles(id) on delete cascade,
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid references public.classes(id) on delete set null,
  origin text not null check (origin in ('home', 'school')),
  status text not null default 'scheduled' check (status in ('scheduled', 'available', 'in_progress', 'completed', 'cancelled')),
  available_at timestamptz not null,
  due_at timestamptz not null,
  first_attempt_id uuid references public.attempts(id) on delete set null,
  best_attempt_id uuid references public.attempts(id) on delete set null,
  completed_at timestamptz,
  completed_late boolean not null default false,
  first_score_pct numeric(5,2),
  first_correct integer,
  first_total integer,
  target_met boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scheduled_assignment_id, student_id)
);

create index if not exists scheduled_allocations_student_due_idx
  on public.scheduled_assignment_allocations(student_user_id, due_at, status);

alter table public.attempts
  add column if not exists scheduled_assignment_id uuid references public.scheduled_assignments(id) on delete set null,
  add column if not exists allocation_id uuid references public.scheduled_assignment_allocations(id) on delete set null;

create index if not exists attempts_allocation_idx
  on public.attempts(allocation_id)
  where allocation_id is not null;

-- 5. Learning Goals & Active Time Telemetry -----------------------------------------------------
create table if not exists public.learning_goals (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  goal_type text not null check (goal_type in ('daily_minutes', 'weekly_minutes', 'daily_assignments', 'weekly_assignments')),
  target_value integer not null check (target_value between 1 and 1440),
  active_days integer[] not null default array[1,2,3,4,5],
  timezone text not null default 'Africa/Accra',
  effective_from date not null default current_date,
  effective_to date,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists learning_goals_student_idx
  on public.learning_goals(student_user_id, status);

create table if not exists public.learning_sessions (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  attempt_id uuid references public.attempts(id) on delete set null,
  allocation_id uuid references public.scheduled_assignment_allocations(id) on delete set null,
  origin text not null default 'practice' check (origin in ('home', 'school', 'practice')),
  subject_code text,
  client_session_id text,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active', 'paused', 'ended'))
);

create index if not exists learning_sessions_student_idx
  on public.learning_sessions(student_user_id, started_at desc);

create table if not exists public.learning_activity_intervals (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.learning_sessions(id) on delete cascade,
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  dedup_key text not null,
  interval_start timestamptz not null,
  interval_end timestamptz not null,
  active_seconds integer not null check (active_seconds between 0 and 120),
  created_at timestamptz not null default now(),
  unique (session_id, dedup_key),
  check (interval_end >= interval_start)
);

create index if not exists learning_intervals_student_time_idx
  on public.learning_activity_intervals(student_user_id, interval_start, interval_end);

-- 6. Reward Rules & Immutable Ledger ------------------------------------------------------------
create table if not exists public.reward_rules (
  id uuid primary key default gen_random_uuid(),
  issuer_user_id uuid not null references public.profiles(id) on delete cascade,
  issuer_role text not null check (issuer_role in ('parent_guardian', 'teacher')),
  scheduled_assignment_id uuid not null unique references public.scheduled_assignments(id) on delete cascade,
  reward_type text not null check (reward_type in ('cash', 'noncash', 'points')),
  currency_code text not null default 'GHS',
  amount_minor bigint not null default 0 check (amount_minor >= 0),
  noncash_label text,
  min_score_pct numeric(5,2) not null check (min_score_pct >= 0 and min_score_pct <= 100),
  eligibility_policy text not null default 'first_on_time' check (eligibility_policy in ('first_on_time', 'first_any', 'best_before_due')),
  status text not null default 'promised' check (status in ('promised', 'voided')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (reward_type <> 'cash' or amount_minor > 0),
  check (reward_type <> 'noncash' or length(trim(coalesce(noncash_label, ''))) > 0)
);

create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  issuer_user_id uuid not null references public.profiles(id) on delete restrict,
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  reward_rule_id uuid not null references public.reward_rules(id) on delete restrict,
  scheduled_assignment_id uuid not null references public.scheduled_assignments(id) on delete restrict,
  allocation_id uuid not null references public.scheduled_assignment_allocations(id) on delete restrict,
  qualifying_attempt_id uuid not null references public.attempts(id) on delete restrict,
  reward_type text not null check (reward_type in ('cash', 'noncash', 'points')),
  currency_code text not null default 'GHS',
  amount_minor bigint not null default 0 check (amount_minor >= 0),
  noncash_label text,
  status text not null default 'earned' check (status in ('earned', 'approved', 'fulfilled', 'voided')),
  earned_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references public.profiles(id),
  fulfilled_at timestamptz,
  fulfilled_by uuid references public.profiles(id),
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reward_rule_id, allocation_id)
);

create index if not exists reward_ledger_issuer_status_idx
  on public.reward_ledger(issuer_user_id, status, earned_at desc);

create index if not exists reward_ledger_student_idx
  on public.reward_ledger(student_user_id, earned_at desc);

create table if not exists public.reward_ledger_events (
  id uuid primary key default gen_random_uuid(),
  reward_ledger_id uuid not null references public.reward_ledger(id) on delete cascade,
  actor_user_id uuid not null references public.profiles(id) on delete restrict,
  prior_status text,
  new_status text not null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 7. RLS Policies -------------------------------------------------------------------------------
alter table public.assignment_templates enable row level security;
alter table public.scheduled_assignment_series enable row level security;
alter table public.scheduled_assignments enable row level security;
alter table public.scheduled_assignment_allocations enable row level security;
alter table public.learning_goals enable row level security;
alter table public.learning_sessions enable row level security;
alter table public.learning_activity_intervals enable row level security;
alter table public.reward_rules enable row level security;
alter table public.reward_ledger enable row level security;
alter table public.reward_ledger_events enable row level security;

drop policy if exists templates_read on public.assignment_templates;
create policy templates_read on public.assignment_templates for select to authenticated
  using (is_system or owner_user_id = auth.uid());

drop policy if exists templates_write on public.assignment_templates;
create policy templates_write on public.assignment_templates for all to authenticated
  using (not is_system and owner_user_id = auth.uid())
  with check (not is_system and owner_user_id = auth.uid());

drop policy if exists scheduled_series_owner on public.scheduled_assignment_series;
create policy scheduled_series_owner on public.scheduled_assignment_series for all to authenticated
  using (owner_user_id = auth.uid() or public.qb_is_platform_admin())
  with check (owner_user_id = auth.uid() or public.qb_is_platform_admin());

drop policy if exists scheduled_assignments_read on public.scheduled_assignments;
create policy scheduled_assignments_read on public.scheduled_assignments for select to authenticated
  using (
    owner_user_id = auth.uid()
    or public.qb_is_platform_admin()
    or exists (
      select 1 from public.scheduled_assignment_allocations saa
      where saa.scheduled_assignment_id = id
        and (saa.student_user_id = auth.uid()
             or (origin = 'home' and quizbox_core.relationship_allows(auth.uid(), saa.student_user_id, 'can_view_progress')))
    )
  );

drop policy if exists scheduled_allocations_read on public.scheduled_assignment_allocations;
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

commit;
