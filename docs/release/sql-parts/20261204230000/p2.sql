-- ---------------------------------------------------------------------------------------------------------------------------------- immutability
-- A decided version never changes, and nothing here is ever deleted. A draft may change only its parameters, effective date, contributors, updated_at, and move to APPROVED or REJECTED.
create or replace function quizbox_league.policy_version_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'LG_POLICY_IMMUTABLE: policy versions are never deleted' using errcode = '55000'; end if;
  if old.status <> 'DRAFT' then raise exception 'LG_POLICY_IMMUTABLE: a % version cannot change', old.status using errcode = '55000'; end if;
  if new.id is distinct from old.id or new.policy_id is distinct from old.policy_id or new.version_no is distinct from old.version_no
     or new.drafted_by is distinct from old.drafted_by or new.created_at is distinct from old.created_at then
    raise exception 'LG_POLICY_IMMUTABLE: identity columns of a version cannot change' using errcode = '55000';
  end if;
  return new;
end $fn$;
drop trigger if exists scoring_policy_versions_guard on quizbox_league.scoring_policy_versions;
create trigger scoring_policy_versions_guard before update or delete on quizbox_league.scoring_policy_versions for each row execute function quizbox_league.policy_version_guard();

create or replace function quizbox_league.policy_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'LG_POLICY_IMMUTABLE: policies are never deleted' using errcode = '55000'; end if;
  if new.id is distinct from old.id or new.market_id is distinct from old.market_id or new.code is distinct from old.code or new.name is distinct from old.name
     or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at or old.retired_on is not null then
    raise exception 'LG_POLICY_IMMUTABLE: only the retirement of a policy can be recorded, once' using errcode = '55000';
  end if;
  return new;
end $fn$;
drop trigger if exists scoring_policies_guard on quizbox_league.scoring_policies;
create trigger scoring_policies_guard before update or delete on quizbox_league.scoring_policies for each row execute function quizbox_league.policy_guard();

create or replace function quizbox_league.policy_event_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  raise exception 'LG_POLICY_IMMUTABLE: the policy history is append-only' using errcode = '55000';
end $fn$;
drop trigger if exists scoring_policy_events_guard on quizbox_league.scoring_policy_events;
create trigger scoring_policy_events_guard before update or delete on quizbox_league.scoring_policy_events for each row execute function quizbox_league.policy_event_guard();

-- ---------------------------------------------------------------------------------------------------------------------------------- the parameters
-- Extension hooks: a later slice (the eligibility rules, slice I) adds parameters by REPLACING these three small functions, never by copying the checks below. In this slice they add nothing.
create or replace function quizbox_league.policy_extension_keys() returns text[] language sql immutable set search_path = '' as $fn$ select array[]::text[] $fn$;
create or replace function quizbox_league.policy_extension_defaults() returns jsonb language sql immutable set search_path = '' as $fn$ select '{}'::jsonb $fn$;
create or replace function quizbox_league.policy_extension_problems(p jsonb) returns jsonb language sql stable set search_path = '' as $fn$ select '[]'::jsonb $fn$;

create or replace function quizbox_league.policy_defaults() returns jsonb language sql stable set search_path = '' as $fn$
  select jsonb_build_object('schema_version', 1, 'sample_cap', 50, 'coverage_threshold_pct', 100, 'time_floor_seconds', 1, 'time_cap_seconds', 300, 'score_decimals', 2,
                            'tiebreak_order', jsonb_build_array('SCORE', 'MEAN_TIME', 'COMPLETION_DATE', 'SHARED_RANK')) || quizbox_league.policy_extension_defaults()
$fn$;

-- A jsonb value as a number, or null when it is missing or not a JSON number (so the range checks below never cast a string).
create or replace function quizbox_league.policy_num(p jsonb, k text) returns numeric language sql immutable set search_path = '' as $fn$
  select case when jsonb_typeof(p -> k) = 'number' then (p ->> k)::numeric end
$fn$;
