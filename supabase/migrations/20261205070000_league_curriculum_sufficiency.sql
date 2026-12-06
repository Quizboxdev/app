-- QuizBox Academic League, Phase 04 (slice O): evidence sufficiency and coverage per curriculum node (the eighth part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-29, proposed in docs/academic-league/PHASE_04_SCOPE.md).
-- Adds, with NO change to any existing table, view, trigger, policy, function or grant, and NOTHING SEEDED but one flag:
--   * quizbox_league.curriculum_thresholds       one new private APPEND-ONLY table: versions of the thresholds that say when a node has enough evidence (kept apart from the scoring policy, so no stored result and no fingerprint can change).
--   * public.league_curriculum_thresholds_set    administrators: append a new version of the thresholds for a market, with a reason. Public.league_curriculum_thresholds_get reads the version that applies on a date (or the defaults).
--   * public.league_curriculum_sufficiency       administrators: for a policy version, a learner and a period, one level of the curriculum like the drill-down (slice N), each node with its STATE and the evidence behind it, and,
--                                                for a node, its COVERAGE: how many of the learning indicators below it are verified, developing or without enough evidence.
-- Ships OFF behind flags.league_curriculum_sufficiency. It also needs flags.league_curriculum_drilldown and every flag slice N needs. Flag off: the functions refuse with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2I).
--   1. A node's evidence is the ELIGIBLE answers (slice I: first answer of a question family only, no assisted answer) on the node and on every node below it. It is NOT limited to the QMI sample: an answer over a topic's quota still counts here.
--   2. State. INSUFFICIENT_EVIDENCE when there are fewer distinct questions than min_distinct_questions, or fewer distinct days than min_distinct_days, or no marks available. Otherwise VERIFIED when the accuracy (marks awarded over marks
--      available) reaches verified_accuracy_pct and the independent share of the answers reaches independent_share_pct; otherwise DEVELOPING. So ONE CORRECT ANSWER NEVER VERIFIES (the minimum number of questions cannot be set below 2), and a node with no evidence is INSUFFICIENT_EVIDENCE, never zero.
--   3. Defaults (OD-29, proposed): 3 questions, 2 days, 80 per cent, independent share 0 (not required), deficiency_accuracy_pct 50 (stored now, used by slice P). The numbers are the owner's to change: a new version is appended with a reason, never edited.
--   4. The thresholds are versioned per market: the version with the highest number among those whose effective_from is on or before the date applies; with none, the defaults apply and the answer says so. A version stores every parameter (the defaults merged in),
--      so a later change of the defaults moves nothing. Updates, deletes and truncates of the table are refused (LG_THRESHOLDS_IMMUTABLE).
--   5. Coverage counts the learning indicators at or below a node, each judged on its own evidence. With no indicator below a node the coverage says 0 indicators and the node still has its own state from its evidence.
--   6. Both reading calls are STABLE and write nothing. Only league_curriculum_thresholds_set writes (one row and one audit entry). Administrators only; nothing is shown to a learner, teacher or parent.
-- Limits, stated plainly: tests use stand-in tables; the real curriculum, bank and evidence are NOT exercised, and the numbers are proposals. No deficiency or recommendation is given yet: that is slice P.
-- Rollback: supabase/rollback/league_curriculum_sufficiency.sql (drops the functions, the table and the flag; the thresholds go with the table: copy them first).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.require_drilldown_admin()') is null or to_regprocedure('quizbox_league.curriculum_tree(jsonb)') is null
     or to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205060000_league_curriculum_drilldown.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_curriculum_sufficiency', 'false', 'Academic League: evidence sufficiency and coverage per curriculum node, and the thresholds that define them (needs the curriculum drill-down flag and its chain)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- the thresholds
create table if not exists quizbox_league.curriculum_thresholds (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  version_no integer not null check (version_no >= 1),
  parameters jsonb not null,
  content_hash text not null,
  effective_from date not null,
  reason text not null check (length(btrim(reason)) >= 10),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (market_id, version_no)
);
alter table quizbox_league.curriculum_thresholds enable row level security;
revoke all on table quizbox_league.curriculum_thresholds from public, anon, authenticated;

create or replace function quizbox_league.curriculum_thresholds_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin raise exception 'LG_THRESHOLDS_IMMUTABLE' using errcode = '55000'; end $fn$;
drop trigger if exists curriculum_thresholds_guard on quizbox_league.curriculum_thresholds;
create trigger curriculum_thresholds_guard before update or delete on quizbox_league.curriculum_thresholds for each row execute function quizbox_league.curriculum_thresholds_guard();
drop trigger if exists curriculum_thresholds_truncate_guard on quizbox_league.curriculum_thresholds;
create trigger curriculum_thresholds_truncate_guard before truncate on quizbox_league.curriculum_thresholds for each statement execute function quizbox_league.curriculum_thresholds_guard();

create or replace function quizbox_league.require_sufficiency_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_drilldown_admin();
  if not coalesce(quizbox_core.flag('flags.league_curriculum_sufficiency'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

-- The defaults (OD-29, proposed). independent_share_pct 0 means the independent share is not required.
create or replace function quizbox_league.curriculum_threshold_defaults() returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object('schema_version', 1, 'min_distinct_questions', 3, 'min_distinct_days', 2, 'verified_accuracy_pct', 80, 'deficiency_accuracy_pct', 50, 'independent_share_pct', 0)
$fn$;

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

-- One level of the curriculum with the state of each node and the coverage of its learning indicators. p_node null: the required subjects. The thresholds are an argument so the caller decides which version applies.
create or replace function quizbox_league.curriculum_sufficiency_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_node uuid, p_th jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb; th jsonb := p_th -> 'parameters';
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs); end if;
  if p_node is not null and not exists (select 1 from quizbox_league.curriculum_tree(merged) t where t.node_id = p_node) then raise exception 'LG_NODE_NOT_IN_POLICY' using errcode = '22023'; end if;
  return (
    with ev as materialized (select * from quizbox_league.curriculum_evidence(merged, p_market, p_period, p_learner)),
    tr as materialized (select * from quizbox_league.curriculum_tree(merged)),
    ind as (
      select i.node_id, i.path, quizbox_league.curriculum_state(x.q, x.d, x.aw, x.av, x.ind, th) as st
        from tr i cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[i.node_id]) x
       where i.node_type = 'learning_indicator'),
    kids as (select t.* from tr t where (p_node is null and t.depth = 0) or (p_node is not null and t.parent_id = p_node)),
    ks as (
      select k.node_id, k.node_type, k.title, exists (select 1 from tr c where c.parent_id = k.node_id) as has_children, x.q, x.d, x.aw, x.av, x.ind,
             (select count(*) from ind i where i.path @> array[k.node_id]) as n_ind,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'VERIFIED') as n_ver,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'DEVELOPING') as n_dev,
             (select count(*) from ind i where i.path @> array[k.node_id] and i.st = 'INSUFFICIENT_EVIDENCE') as n_ins
        from kids k cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[k.node_id]) x),
    nd as (select t.* from tr t where t.node_id = p_node),
    nx as (
      select n.*, x.q, x.d, x.aw, x.av, x.ind,
             (select count(*) from ind i where i.path @> array[n.node_id]) as n_ind,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'VERIFIED') as n_ver,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'DEVELOPING') as n_dev,
             (select count(*) from ind i where i.path @> array[n.node_id] and i.st = 'INSUFFICIENT_EVIDENCE') as n_ins
        from nd n cross join lateral (
          select count(*) as q, count(distinct z.day) as d, coalesce(sum(z.marks_awarded), 0) as aw, coalesce(sum(z.marks_available), 0) as av, count(*) filter (where z.independence = 'INDEPENDENT') as ind
            from ev z where z.path @> array[n.node_id]) x)
    select jsonb_build_object('problems', '[]'::jsonb,
      'node', (select jsonb_build_object('node_id', n.node_id, 'node_type', n.node_type, 'title', n.title, 'depth', n.depth, 'subject_node_id', n.subject_node_id,
                 'path', (select jsonb_agg(jsonb_build_object('node_id', t.node_id, 'node_type', t.node_type, 'title', t.title) order by t.depth) from tr t where t.node_id = any(n.path)),
                 'evidence', quizbox_league.curriculum_evidence_json(n.q, n.d, n.aw, n.av, n.ind, th),
                 'coverage', jsonb_build_object('indicators', n.n_ind, 'verified', n.n_ver, 'developing', n.n_dev, 'insufficient_evidence', n.n_ins)) from nx n),
      'children', coalesce((select jsonb_agg(jsonb_build_object('node_id', k.node_id, 'node_type', k.node_type, 'title', k.title, 'has_children', k.has_children,
           'evidence', quizbox_league.curriculum_evidence_json(k.q, k.d, k.aw, k.av, k.ind, th),
           'coverage', jsonb_build_object('indicators', k.n_ind, 'verified', k.n_ver, 'developing', k.n_dev, 'insufficient_evidence', k.n_ins)) order by k.title, k.node_id) from ks k), '[]'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the calls
-- Append a new version of the thresholds of a market. The version applies from p_effective_from (not before the latest version's date), with a reason. Nothing is ever edited.
create or replace function public.league_curriculum_thresholds_set(p_market uuid, p_parameters jsonb, p_effective_from date, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare merged jsonb; probs jsonb; latest quizbox_league.curriculum_thresholds; nid uuid; vno integer;
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_market is null or p_parameters is null or p_effective_from is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if p_reason is null or length(btrim(p_reason)) < 10 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if not exists (select 1 from public.markets m where m.id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  probs := quizbox_league.curriculum_threshold_problems(p_parameters);
  if jsonb_array_length(probs) > 0 then raise exception 'LG_THRESHOLDS_INVALID' using errcode = '22023', detail = probs::text; end if;
  merged := quizbox_league.curriculum_threshold_defaults() || p_parameters;
  select * into latest from quizbox_league.curriculum_thresholds x where x.market_id = p_market order by x.version_no desc limit 1;
  if found and p_effective_from < latest.effective_from then raise exception 'LG_THRESHOLDS_DATE_ORDER' using errcode = '22023'; end if;
  vno := coalesce(latest.version_no, 0) + 1;
  insert into quizbox_league.curriculum_thresholds(market_id, version_no, parameters, content_hash, effective_from, reason, created_by)
  values (p_market, vno, merged, md5(merged::text), p_effective_from, btrim(p_reason), auth.uid()) returning id into nid;
  perform quizbox_core.audit('league.curriculum_thresholds_set', 'curriculum_thresholds', nid, jsonb_build_object('market_id', p_market, 'version_no', vno, 'effective_from', p_effective_from));
  return jsonb_build_object('version_id', nid, 'version_no', vno, 'effective_from', p_effective_from, 'content_hash', md5(merged::text), 'parameters', merged);
end $fn$;

-- The thresholds that apply in a market on a date (today by default), or the defaults.
create or replace function public.league_curriculum_thresholds_get(p_market uuid, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_market is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return quizbox_league.curriculum_thresholds_for(p_market, coalesce(p_on, (now() at time zone 'UTC')::date));
end $fn$;

-- One level of the curriculum for a learner and a period, with the state of each node and the coverage of its indicators, under the thresholds that apply on p_on (today by default) in the version's market.
create or replace function public.league_curriculum_sufficiency(p_version uuid, p_learner uuid, p_period uuid, p_node uuid default null, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; th jsonb;
begin
  perform quizbox_league.require_sufficiency_admin();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  th := quizbox_league.curriculum_thresholds_for(pol.market_id, coalesce(p_on, (now() at time zone 'UTC')::date));
  return jsonb_build_object('version_id', v.id, 'period_id', p_period, 'learner_user_id', p_learner, 'thresholds', th)
         || quizbox_league.curriculum_sufficiency_json(v.parameters, pol.market_id, p_period, p_learner, p_node, th);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.curriculum_thresholds_guard(), quizbox_league.require_sufficiency_admin(), quizbox_league.curriculum_threshold_defaults(), quizbox_league.curriculum_threshold_problems(jsonb),
  quizbox_league.curriculum_thresholds_for(uuid, date), quizbox_league.curriculum_state(bigint, bigint, numeric, numeric, bigint, jsonb), quizbox_league.curriculum_evidence(jsonb, uuid, uuid, uuid),
  quizbox_league.curriculum_evidence_json(bigint, bigint, numeric, numeric, bigint, jsonb), quizbox_league.curriculum_sufficiency_json(jsonb, uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.league_curriculum_thresholds_set(uuid, jsonb, date, text), public.league_curriculum_thresholds_get(uuid, date), public.league_curriculum_sufficiency(uuid, uuid, uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.league_curriculum_thresholds_set(uuid, jsonb, date, text), public.league_curriculum_thresholds_get(uuid, date), public.league_curriculum_sufficiency(uuid, uuid, uuid, uuid, date) to authenticated;

commit;
notify pgrst, 'reload schema';
