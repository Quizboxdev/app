-- Academic League Phase 04 slice Q. An immutable sequence of remediation statuses, derived from
-- curriculum evidence and existing assignment targets. This slice is administrator-only and off by default.


do $check$
begin
  if to_regprocedure('quizbox_league.require_deficiency_admin()') is null
     or to_regprocedure('quizbox_league.curriculum_findings(jsonb,uuid,uuid,uuid,jsonb,text)') is null
     or (
       select count(*) from information_schema.columns
       where table_schema = 'public' and (
         (table_name = 'assignments' and column_name in ('id','status','published_at','remediation_node_id'))
         or (table_name = 'assignment_targets' and column_name in ('assignment_id','membership_id','status'))
         or (table_name = 'class_memberships' and column_name in ('id','student_user_id'))
       )
     ) <> 9 then
    raise exception 'LG_SOURCE_SHAPE: slice P and targeted assignment recipients are required';
  end if;
end $check$;

insert into public.platform_settings(key, value, description)
select 'flags.league_curriculum_remediation', 'false'::jsonb, 'Academic League: record evidence-derived curriculum remediation statuses for administrators'
where not exists (
  select 1 from public.platform_settings where key = 'flags.league_curriculum_remediation' and scope_type = 'global'
);

create table if not exists quizbox_league.curriculum_remediation_events (
  id bigint generated always as identity primary key,
  version_id uuid not null references quizbox_league.scoring_policy_versions(id) on delete restrict,
  period_id uuid not null references quizbox_league.academic_periods(id) on delete restrict,
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  node_id uuid not null,
  status text not null check (status in ('OPEN','ASSIGNED','IMPROVING','RESOLVED','REOPENED')),
  threshold_snapshot jsonb not null,
  evidence_through timestamptz not null,
  accuracy numeric check (accuracy between 0 and 100),
  assignment_id uuid,
  recorded_at timestamptz not null default clock_timestamp(),
  check ((status = 'ASSIGNED') = (assignment_id is not null)),
  check ((status = 'ASSIGNED') = (accuracy is null))
);

create index if not exists lg_curriculum_remediation_current
  on quizbox_league.curriculum_remediation_events (version_id, period_id, learner_user_id, node_id, id desc);

alter table quizbox_league.curriculum_remediation_events enable row level security;
revoke all on quizbox_league.curriculum_remediation_events from public, anon, authenticated;
revoke all on sequence quizbox_league.curriculum_remediation_events_id_seq from public, anon, authenticated;

create or replace function quizbox_league.guard_curriculum_remediation_events() returns trigger
language plpgsql security definer set search_path = '' as $guard$
begin
  -- Account erasure cascades after the parent profile has gone.
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.profiles p where p.id = old.learner_user_id) then
      return old;
    end if;
  end if;
  raise exception 'LG_REMEDIATION_APPEND_ONLY' using errcode = '55000';
end $guard$;

drop trigger if exists lg_curriculum_remediation_immutable on quizbox_league.curriculum_remediation_events;
create trigger lg_curriculum_remediation_immutable before update or delete on quizbox_league.curriculum_remediation_events
for each row execute function quizbox_league.guard_curriculum_remediation_events();

drop trigger if exists lg_curriculum_remediation_no_truncate on quizbox_league.curriculum_remediation_events;
create trigger lg_curriculum_remediation_no_truncate before truncate on quizbox_league.curriculum_remediation_events
for each statement execute function quizbox_league.guard_curriculum_remediation_events();

create or replace function quizbox_league.require_remediation_admin() returns void
language plpgsql stable security definer set search_path = '' as $guard$
begin
  perform quizbox_league.require_deficiency_admin();
  if not coalesce(quizbox_core.flag('flags.league_curriculum_remediation'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $guard$;

create or replace function quizbox_league.curriculum_remediation_scope(p_version uuid, p_period uuid)
returns table (market_id uuid, params jsonb, starts_on date, ends_on date)
language plpgsql stable security definer set search_path = '' as $scope$
declare v quizbox_league.scoring_policy_versions; per quizbox_league.academic_periods;
begin
  if p_version is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions sv where sv.id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into per from quizbox_league.academic_periods ap where ap.id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  select sp.market_id into market_id from quizbox_league.scoring_policies sp where sp.id = v.policy_id;
  if per.market_id <> market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  params := quizbox_league.policy_defaults() || v.parameters;
  starts_on := per.starts_on;
  ends_on := per.ends_on;
  return next;
end $scope$;
