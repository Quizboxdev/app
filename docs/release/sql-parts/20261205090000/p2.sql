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


notify pgrst, 'reload schema';
