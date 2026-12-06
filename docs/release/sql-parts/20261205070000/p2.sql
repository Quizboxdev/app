-- The problems of a set of thresholds (merged with the defaults first): unknown keys, and values out of range or of the wrong kind. An empty list means valid.
create or replace function quizbox_league.curriculum_threshold_problems(p_params jsonb) returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare p jsonb := quizbox_league.curriculum_threshold_defaults() || coalesce(p_params, '{}'::jsonb); out jsonb := '[]'::jsonb; k text; v jsonb;
begin
  if jsonb_typeof(coalesce(p_params, '{}'::jsonb)) <> 'object' then return jsonb_build_array(jsonb_build_object('code', 'NOT_AN_OBJECT')); end if;
  for k in select jsonb_object_keys(coalesce(p_params, '{}'::jsonb)) loop
    if not (quizbox_league.curriculum_threshold_defaults() ? k) then out := out || jsonb_build_object('code', 'UNKNOWN_KEY', 'field', k); end if;
  end loop;
  v := p -> 'min_distinct_questions';
  if jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]+$' or (v #>> '{}')::numeric < 2 or (v #>> '{}')::numeric > 100 then out := out || jsonb_build_object('code', 'MIN_QUESTIONS', 'field', 'min_distinct_questions'); end if;
  v := p -> 'min_distinct_days';
  if jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]+$' or (v #>> '{}')::numeric < 1 or (v #>> '{}')::numeric > 60 then out := out || jsonb_build_object('code', 'MIN_DAYS', 'field', 'min_distinct_days'); end if;
  v := p -> 'verified_accuracy_pct';
  if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric <= 0 or (v #>> '{}')::numeric > 100 then out := out || jsonb_build_object('code', 'VERIFIED_ACCURACY', 'field', 'verified_accuracy_pct'); end if;
  v := p -> 'deficiency_accuracy_pct';
  if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0 or (v #>> '{}')::numeric > 100 then out := out || jsonb_build_object('code', 'DEFICIENCY_ACCURACY', 'field', 'deficiency_accuracy_pct');
  elsif jsonb_typeof(p -> 'verified_accuracy_pct') = 'number' and (v #>> '{}')::numeric > (p ->> 'verified_accuracy_pct')::numeric then out := out || jsonb_build_object('code', 'DEFICIENCY_ABOVE_VERIFIED', 'field', 'deficiency_accuracy_pct'); end if;
  v := p -> 'independent_share_pct';
  if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0 or (v #>> '{}')::numeric > 100 then out := out || jsonb_build_object('code', 'INDEPENDENT_SHARE', 'field', 'independent_share_pct'); end if;
  return out;
end $fn$;

-- The version that applies in a market on a date: its parameters (merged with the defaults), its id and number, or the defaults with source DEFAULTS.
create or replace function quizbox_league.curriculum_thresholds_for(p_market uuid, p_on date) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare t quizbox_league.curriculum_thresholds;
begin
  select * into t from quizbox_league.curriculum_thresholds x where x.market_id = p_market and x.effective_from <= p_on order by x.version_no desc limit 1;
  if not found then return jsonb_build_object('source', 'DEFAULTS', 'version_id', null, 'version_no', null, 'effective_from', null, 'parameters', quizbox_league.curriculum_threshold_defaults()); end if;
  return jsonb_build_object('source', 'VERSION', 'version_id', t.id, 'version_no', t.version_no, 'effective_from', t.effective_from, 'content_hash', t.content_hash, 'parameters', quizbox_league.curriculum_threshold_defaults() || t.parameters);
end $fn$;

-- The state of a set of answers: pure, so the same figures always give the same state.
create or replace function quizbox_league.curriculum_state(q bigint, d bigint, aw numeric, av numeric, indep bigint, th jsonb) returns text language sql immutable set search_path = '' as $fn$
  select case
    when q < (th ->> 'min_distinct_questions')::numeric or d < (th ->> 'min_distinct_days')::numeric or coalesce(av, 0) <= 0 then 'INSUFFICIENT_EVIDENCE'
    when 100 * aw / av >= (th ->> 'verified_accuracy_pct')::numeric and 100.0 * indep / q >= (th ->> 'independent_share_pct')::numeric then 'VERIFIED'
    else 'DEVELOPING' end
$fn$;

-- The eligible answers of a learner on the required curriculum, each with the path of its node.
create or replace function quizbox_league.curriculum_evidence(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (ledger_id uuid, node_id uuid, path uuid[], day date, independence text, marks_awarded numeric, marks_available numeric)
language sql stable security definer set search_path = '' as $fn$
  select e.ledger_id, e.curriculum_node_id, t.path, (e.occurred_at at time zone 'UTC')::date, e.independence, e.marks_awarded, e.marks_available
    from quizbox_league.eligibility_rows(p_params, p_market, p_period, p_learner) e
    join quizbox_league.curriculum_tree(p_params) t on t.node_id = e.curriculum_node_id
   where e.counted
$fn$;

-- The evidence and the state of a set of answers as the answer shows them.
create or replace function quizbox_league.curriculum_evidence_json(q bigint, d bigint, aw numeric, av numeric, indep bigint, th jsonb) returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object('state', quizbox_league.curriculum_state(q, d, aw, av, indep, th),
    'distinct_questions', q, 'distinct_days', d, 'marks_awarded', coalesce(aw, 0), 'marks_available', coalesce(av, 0),
    'accuracy_pct', case when coalesce(av, 0) > 0 then round(100 * aw / av, 2) end,
    'independent_share_pct', case when q > 0 then round(100.0 * indep / q, 2) end)
$fn$;
