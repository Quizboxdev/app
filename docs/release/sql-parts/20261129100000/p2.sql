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
