-- Academic League Phase 04 slice Q. An immutable sequence of remediation statuses, derived from
-- curriculum evidence and existing assignment targets. This slice is administrator-only and off by default.
begin;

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

-- A status can be requested only by re-evaluating its underlying evidence. Each refresh can append
-- one transition. Concurrent refreshes of the same case serialize before finding its latest row.
create or replace function public.league_curriculum_remediation_refresh(
  p_version uuid, p_period uuid, p_learner uuid, p_node uuid, p_on date default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $refresh$
declare
  scope record;
  latest quizbox_league.curriculum_remediation_events;
  cycle quizbox_league.curriculum_remediation_events;
  th jsonb;
  problems jsonb;
  next_status text;
  matched_assignment uuid;
  cutoff timestamptz;
  latest_evidence timestamptz;
  evidence_state text;
  sample_accuracy numeric;
  changed boolean := false;
begin
  perform quizbox_league.require_remediation_admin();
  if p_learner is null or p_node is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into scope from quizbox_league.curriculum_remediation_scope(p_version, p_period);
  problems := quizbox_league.policy_shape_problems(scope.params);
  if jsonb_array_length(problems) > 0 then
    return jsonb_build_object('status', null, 'changed', false, 'problems', problems);
  end if;
  if not exists (select 1 from quizbox_league.curriculum_tree(scope.params) t where t.node_id = p_node) then
    raise exception 'LG_NODE_NOT_IN_POLICY' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(concat_ws('/', p_version, p_period, p_learner, p_node), 0));
  select * into latest from quizbox_league.curriculum_remediation_events e
    where e.version_id = p_version and e.period_id = p_period and e.learner_user_id = p_learner and e.node_id = p_node
    order by e.id desc limit 1;

  if latest.id is null then
    th := quizbox_league.curriculum_thresholds_for(scope.market_id, coalesce(p_on, (now() at time zone 'UTC')::date));
  else
    select * into cycle from quizbox_league.curriculum_remediation_events e
      where e.version_id = p_version and e.period_id = p_period and e.learner_user_id = p_learner and e.node_id = p_node
        and e.status in ('OPEN','REOPENED')
      order by e.id desc limit 1;
    th := cycle.threshold_snapshot;
    cutoff := case when latest.status = 'RESOLVED' then latest.evidence_through else cycle.evidence_through end;

    if latest.status in ('OPEN','REOPENED') then
      select a.id into matched_assignment
        from public.assignments a
        join public.assignment_targets t on t.assignment_id = a.id
        join public.class_memberships m on m.id = t.membership_id
       where a.remediation_node_id = p_node and a.status::text = 'published' and t.status::text = 'active'
         and m.student_user_id = p_learner and a.published_at > cycle.evidence_through
         and a.published_at < (scope.ends_on::timestamp at time zone 'UTC')
       order by a.published_at, a.id limit 1;
    end if;
  end if;

  if matched_assignment is not null then
    next_status := 'ASSIGNED';
    latest_evidence := cycle.evidence_through;
  else
    select quizbox_league.curriculum_state(
      count(*), count(distinct evidence.day), sum(evidence.marks_awarded), sum(evidence.marks_available),
      count(*) filter (where evidence.independence = 'INDEPENDENT'), th -> 'parameters'
    ), 100 * sum(evidence.marks_awarded) / nullif(sum(evidence.marks_available), 0), max(ledger.occurred_at)
    into evidence_state, sample_accuracy, latest_evidence
    from quizbox_league.curriculum_evidence(scope.params, scope.market_id, p_period, p_learner) evidence
    join quizbox_league.evidence_ledger ledger on ledger.id = evidence.ledger_id
    where evidence.path @> array[p_node] and (cutoff is null or ledger.occurred_at > cutoff);

    if evidence_state = 'DEVELOPING' and sample_accuracy < (th -> 'parameters' ->> 'deficiency_accuracy_pct')::numeric then
      if latest.id is null then
        next_status := 'OPEN';
      elsif latest.status = 'RESOLVED' then
        next_status := 'REOPENED';
      end if;
    end if;
    if latest.status in ('OPEN','REOPENED','ASSIGNED','IMPROVING') and latest_evidence > latest.evidence_through then
      if evidence_state = 'VERIFIED' then
        next_status := 'RESOLVED';
      elsif latest.status <> 'IMPROVING' and evidence_state = 'DEVELOPING' and sample_accuracy > cycle.accuracy then
        next_status := 'IMPROVING';
      end if;
    end if;
  end if;

  if next_status is not null then
    insert into quizbox_league.curriculum_remediation_events
      (version_id, period_id, learner_user_id, node_id, status, threshold_snapshot, evidence_through, accuracy, assignment_id)
    values (p_version, p_period, p_learner, p_node, next_status, th, latest_evidence, sample_accuracy, matched_assignment)
    returning * into latest;
    changed := true;
  end if;
  return jsonb_build_object('status', latest.status, 'changed', changed, 'problems', '[]'::jsonb);
end $refresh$;

create or replace function public.league_curriculum_remediation_counts(p_version uuid, p_period uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $counts$
declare result jsonb;
begin
  perform quizbox_league.require_remediation_admin();
  perform quizbox_league.curriculum_remediation_scope(p_version, p_period);
  with latest as (
    select distinct on (e.learner_user_id, e.node_id) e.status
      from quizbox_league.curriculum_remediation_events e
     where e.version_id = p_version and e.period_id = p_period
     order by e.learner_user_id, e.node_id, e.id desc
  )
  select jsonb_build_object('total', count(*),
    'OPEN', count(*) filter (where status = 'OPEN'),
    'ASSIGNED', count(*) filter (where status = 'ASSIGNED'),
    'IMPROVING', count(*) filter (where status = 'IMPROVING'),
    'RESOLVED', count(*) filter (where status = 'RESOLVED'),
    'REOPENED', count(*) filter (where status = 'REOPENED'))
  into result from latest;
  return result;
end $counts$;

revoke all on function quizbox_league.guard_curriculum_remediation_events(), quizbox_league.require_remediation_admin(),
  quizbox_league.curriculum_remediation_scope(uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_curriculum_remediation_refresh(uuid, uuid, uuid, uuid, date),
  public.league_curriculum_remediation_counts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_curriculum_remediation_refresh(uuid, uuid, uuid, uuid, date),
  public.league_curriculum_remediation_counts(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
