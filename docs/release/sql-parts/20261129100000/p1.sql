-- Scheduled Assignments, Parent Learning Intelligence, Teacher Engagement & Reward Ledger
-- Additive migration; preserves all existing QuizBox tables, RPCs and workflows.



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
