-- QuizBox Academic League, Phase 03 (slice H): the scoring policy, with immutable approved versions, effective dates, a dry run and two-administrator approval (part of migration M5 in docs/academic-league/MIGRATION_REGISTER.md; formula parameters of 5A in PHASE_03_SCOPE.md).
-- Adds, with NO change to any existing table, function, trigger, policy or grant, and NOTHING SEEDED (no policy row exists after this migration; no ranking reads a policy yet):
--   * quizbox_league.scoring_policies           one named policy per market (code, name); it can be RETIRED from a date, never deleted;
--   * quizbox_league.scoring_policy_versions    the versions of a policy: DRAFT, then APPROVED or REJECTED. An approved or rejected version NEVER changes again. It carries the parameters, the effective date and a SHA-256 fingerprint;
--   * quizbox_league.scoring_policy_events      append-only history of who drafted, edited, approved, rejected or retired, with the reason;
--   * administrator functions league_policy_create / _draft / _revise / _dry_run / _approve / _reject / _retire, all audited (quizbox_core.audit);
--   * league_policy_active(market, code, date) and league_policy_list(market): what any market member may read (approved versions only; administrators also see drafts).
-- Ships OFF behind its own flag, flags.league_scoring_policy (it also needs the hierarchy flag). Flag off: every function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2B):
--   * The parameters are DATA, not code. Schema version 1 has: sample_cap (50), coverage_threshold_pct (100), time_floor_seconds (1), time_cap_seconds (300), score_decimals (2), tiebreak_order (SCORE, MEAN_TIME, COMPLETION_DATE,
--     SHARED_RANK; SCORE first), level_codes (the academic levels the policy covers) and required_subjects (a list of subject_node_id and weight). An unknown key, a wrong type or an out-of-range number is refused.
--   * Quota per topic. A subject with n required topics gets q = floor(sample_cap / n) questions per topic and a remainder r = sample_cap - n * q, which goes to the topics with the most available questions (decided when a learner
--     is evaluated, slice J). Example: sample_cap 50 and n = 8 give q = 6 and r = 2 (8 x 6 + 2 = 50). A subject with MORE topics than sample_cap cannot be approved: it would have a quota of 0 for some topics.
--   * Weights. The subject weights are numbers above 0 and must add to exactly 100 when the version is APPROVED (a draft may be incomplete).
--   * Two administrators. The administrator who drafts or edits a version can NEVER approve it (LG_SELF_APPROVAL). A different administrator approves or rejects it. Every step is audited and recorded in the events table.
--   * Immutable once decided. An APPROVED or REJECTED version cannot be updated or deleted (LG_POLICY_IMMUTABLE), by anyone, including the database owner through the application. To change a policy, draft a new version.
--   * Effective dates. A version takes effect on its effective_from date (UTC). The date must not be in the past on the day of approval and must be after the effective date of every version of the same policy already approved, so a
--     result computed under an earlier version is never silently re-read under a later one. The version that applies on a date is the approved version with the latest effective_from on or before it, unless the policy is retired by then.
--   * Fingerprint. content_hash = sha256(parameters as canonical jsonb text, then the effective date), set at approval. It is what a stored result will cite (slice L).
-- Limits, stated plainly: the TOPICS of a subject are counted from public.curriculum_nodes (every descendant of type topic, at any depth); which topics are REQUIRED for a level is a later decision (slice I and J), so this slice only guards
-- that a subject does not have more topics than the sample can cover. Nothing here scores anyone. Tests use stand-in public tables.
-- Rollback: supabase/rollback/league_scoring_policy.sql (drops the tables, functions and the flag; nothing else changes; no ranking depends on them yet).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.require_on()') is null or to_regclass('quizbox_league.academic_periods') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204100000_league_hierarchy_foundation.sql first'; end if;
  if to_regclass('public.curriculum_nodes') is null then raise exception 'LG_SOURCE_SHAPE: public.curriculum_nodes is missing'; end if;
  if to_regclass('public.academic_levels') is null then raise exception 'LG_SOURCE_SHAPE: public.academic_levels is missing'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_policy', 'false', 'Academic League: scoring policy (versioned parameters, two-administrator approval, effective dates, dry run)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_policy_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_policy'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- tables
create table if not exists quizbox_league.scoring_policies (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  code text not null check (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text not null check (btrim(name) <> ''),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  retired_on date,
  retired_by uuid,
  unique (market_id, code)
);

create table if not exists quizbox_league.scoring_policy_versions (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references quizbox_league.scoring_policies(id),
  version_no integer not null check (version_no >= 1),
  status text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'REJECTED')),
  parameters jsonb not null,
  effective_from date not null,
  drafted_by uuid not null,
  contributors uuid[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  content_hash text,
  unique (policy_id, version_no),
  constraint scoring_policy_versions_decided check (
    (status = 'DRAFT' and decided_by is null and decided_at is null and content_hash is null)
    or (status = 'APPROVED' and decided_by is not null and decided_at is not null and content_hash is not null)
    or (status = 'REJECTED' and decided_by is not null and decided_at is not null and content_hash is null and btrim(coalesce(decision_note, '')) <> ''))
);
create unique index if not exists scoring_policy_versions_one_draft on quizbox_league.scoring_policy_versions(policy_id) where status = 'DRAFT';

create table if not exists quizbox_league.scoring_policy_events (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  policy_id uuid not null references quizbox_league.scoring_policies(id),
  version_id uuid references quizbox_league.scoring_policy_versions(id),
  event text not null check (event in ('CREATED', 'DRAFTED', 'EDITED', 'APPROVED', 'REJECTED', 'RETIRED')),
  actor_user_id uuid not null,
  note text,
  details jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index if not exists scoring_policy_events_policy on quizbox_league.scoring_policy_events(policy_id, seq);

do $$ declare t text; begin
  foreach t in array array['scoring_policies', 'scoring_policy_versions', 'scoring_policy_events'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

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

-- Structure only: what a DRAFT must satisfy. Returns a jsonb array of {code, field}; empty means the shape is right. p is the parameters AFTER the defaults were merged in.
create or replace function quizbox_league.policy_shape_problems(p jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare out jsonb := '[]'::jsonb; k text; allowed text[] := array['schema_version', 'sample_cap', 'coverage_threshold_pct', 'time_floor_seconds', 'time_cap_seconds', 'score_decimals', 'tiebreak_order', 'level_codes', 'required_subjects'] || quizbox_league.policy_extension_keys();
        e jsonb; seen uuid[] := '{}'; u uuid; o text[]; bad boolean;
        cap numeric := quizbox_league.policy_num(p, 'sample_cap'); cov numeric := quizbox_league.policy_num(p, 'coverage_threshold_pct');
        fl numeric := quizbox_league.policy_num(p, 'time_floor_seconds'); tc numeric := quizbox_league.policy_num(p, 'time_cap_seconds'); dec numeric := quizbox_league.policy_num(p, 'score_decimals');
begin
  if p is null or jsonb_typeof(p) <> 'object' then return jsonb_build_array(jsonb_build_object('code', 'PARAMETERS_NOT_AN_OBJECT', 'field', null)); end if;
  for k in select jsonb_object_keys(p) loop
    if not (k = any (allowed)) then out := out || jsonb_build_object('code', 'UNKNOWN_KEY', 'field', k); end if;
  end loop;
  if p -> 'schema_version' is distinct from to_jsonb(1) then out := out || jsonb_build_object('code', 'SCHEMA_VERSION', 'field', 'schema_version'); end if;
  if cap is null or cap <> trunc(cap) or cap not between 1 and 100 then out := out || jsonb_build_object('code', 'SAMPLE_CAP_RANGE', 'field', 'sample_cap'); end if;
  if cov is null or cov <= 0 or cov > 100 then out := out || jsonb_build_object('code', 'COVERAGE_RANGE', 'field', 'coverage_threshold_pct'); end if;
  if fl is null or fl <> trunc(fl) or fl < 0 then out := out || jsonb_build_object('code', 'TIME_FLOOR_RANGE', 'field', 'time_floor_seconds'); end if;
  if tc is null or tc <> trunc(tc) or tc not between 1 and 3600 then out := out || jsonb_build_object('code', 'TIME_CAP_RANGE', 'field', 'time_cap_seconds'); end if;
  if fl is not null and tc is not null and fl > tc then out := out || jsonb_build_object('code', 'TIME_FLOOR_ABOVE_CAP', 'field', 'time_floor_seconds'); end if;
  if dec is null or dec <> trunc(dec) or dec not between 0 and 4 then out := out || jsonb_build_object('code', 'SCORE_DECIMALS_RANGE', 'field', 'score_decimals'); end if;
  -- the tie-break order: a permutation of the four keys with SCORE first
  if jsonb_typeof(p -> 'tiebreak_order') is distinct from 'array' then out := out || jsonb_build_object('code', 'TIEBREAK_NOT_A_LIST', 'field', 'tiebreak_order');
  else
    select array_agg(x order by ord) into o from jsonb_array_elements_text(p -> 'tiebreak_order') with ordinality t(x, ord);
    if o is null or (select count(distinct x) from unnest(o) x) <> 4 or not (o <@ array['SCORE', 'MEAN_TIME', 'COMPLETION_DATE', 'SHARED_RANK']) then out := out || jsonb_build_object('code', 'TIEBREAK_NOT_A_PERMUTATION', 'field', 'tiebreak_order');
    elsif o[1] <> 'SCORE' then out := out || jsonb_build_object('code', 'TIEBREAK_SCORE_FIRST', 'field', 'tiebreak_order');
    end if;
  end if;
  -- optional until approval, but if present they must be well formed
  if p ? 'level_codes' then
    if jsonb_typeof(p -> 'level_codes') <> 'array' then out := out || jsonb_build_object('code', 'LEVEL_CODES_SHAPE', 'field', 'level_codes');
    elsif jsonb_array_length(p -> 'level_codes') = 0 or exists (select 1 from jsonb_array_elements(p -> 'level_codes') x where jsonb_typeof(x) <> 'string')
          or (select count(distinct x) from jsonb_array_elements_text(p -> 'level_codes') x) <> jsonb_array_length(p -> 'level_codes') then out := out || jsonb_build_object('code', 'LEVEL_CODES_SHAPE', 'field', 'level_codes');
    end if;
  end if;
  if p ? 'required_subjects' then
    if jsonb_typeof(p -> 'required_subjects') <> 'array' or jsonb_array_length(p -> 'required_subjects') = 0 then out := out || jsonb_build_object('code', 'SUBJECTS_SHAPE', 'field', 'required_subjects');
    else
      for e in select x from jsonb_array_elements(p -> 'required_subjects') x loop
        bad := case when jsonb_typeof(e) <> 'object' then true
                    else exists (select 1 from jsonb_object_keys(e) kk where kk not in ('subject_node_id', 'weight'))
                         or (e ->> 'subject_node_id') is null or (e ->> 'subject_node_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         or quizbox_league.policy_num(e, 'weight') is null or quizbox_league.policy_num(e, 'weight') <= 0 or quizbox_league.policy_num(e, 'weight') > 100 end;
        if bad then out := out || jsonb_build_object('code', 'SUBJECT_ENTRY_SHAPE', 'field', 'required_subjects'); continue; end if;
        u := (e ->> 'subject_node_id')::uuid;
        if u = any (seen) then out := out || jsonb_build_object('code', 'SUBJECT_DUPLICATE', 'field', 'required_subjects'); end if;
        seen := seen || u;
      end loop;
    end if;
  end if;
  return out || quizbox_league.policy_extension_problems(p);
end $fn$;

-- What approval needs on top of the shape: the policy must be complete and agree with the curriculum. Returns {problems: [{code, field, ...}], subjects: [...], weights_sum}.
-- subjects: for each required subject, its title, number of topics n, quota q = floor(cap / n) and remainder r = cap - n * q.
create or replace function quizbox_league.policy_content_check(p jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare problems jsonb := '[]'::jsonb; subjects jsonb := '[]'::jsonb; e jsonb; cap int; n int; q int; ttl text; typ text; wsum numeric := 0; lv text;
begin
  cap := coalesce((p ->> 'sample_cap')::int, 50);
  if not (p ? 'level_codes') then problems := problems || jsonb_build_object('code', 'LEVEL_CODES_MISSING', 'field', 'level_codes');
  elsif jsonb_typeof(p -> 'level_codes') = 'array' then
    for lv in select jsonb_array_elements_text(p -> 'level_codes') loop
      if not exists (select 1 from public.academic_levels a where a.code = lv and coalesce(a.is_active, true)) then problems := problems || jsonb_build_object('code', 'LEVEL_UNKNOWN', 'field', 'level_codes', 'value', lv); end if;
    end loop;
  end if;
  if not (p ? 'required_subjects') then problems := problems || jsonb_build_object('code', 'SUBJECTS_MISSING', 'field', 'required_subjects');
  elsif jsonb_typeof(p -> 'required_subjects') = 'array' then
    for e in select x from jsonb_array_elements(p -> 'required_subjects') x loop
      continue when jsonb_typeof(e) <> 'object' or (e ->> 'subject_node_id') is null or (e ->> 'subject_node_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or quizbox_league.policy_num(e, 'weight') is null;
      wsum := wsum + quizbox_league.policy_num(e, 'weight');
      select c.title, c.node_type::text into ttl, typ from public.curriculum_nodes c where c.id = (e ->> 'subject_node_id')::uuid;
      if not found then problems := problems || jsonb_build_object('code', 'SUBJECT_NOT_FOUND', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id'); continue; end if;
      if lower(typ) <> 'subject' then problems := problems || jsonb_build_object('code', 'NODE_NOT_A_SUBJECT', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id', 'node_type', typ); continue; end if;
      with recursive d(id) as (select c.id from public.curriculum_nodes c where c.parent_id = (e ->> 'subject_node_id')::uuid union select c.id from public.curriculum_nodes c join d on c.parent_id = d.id)
      select count(*) into n from public.curriculum_nodes c join d on d.id = c.id where lower(c.node_type::text) = 'topic';
      if n = 0 then problems := problems || jsonb_build_object('code', 'SUBJECT_HAS_NO_TOPICS', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id');
      elsif n > cap then problems := problems || jsonb_build_object('code', 'SUBJECT_TOPICS_EXCEED_SAMPLE', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id', 'topics', n, 'sample_cap', cap);
      end if;
      q := case when n > 0 then cap / n end;
      subjects := subjects || jsonb_build_object('subject_node_id', e ->> 'subject_node_id', 'title', ttl, 'weight', e -> 'weight', 'topics', n, 'quota_per_topic', q, 'remainder', case when n > 0 then cap - n * q end);
    end loop;
    if wsum <> 100 then problems := problems || jsonb_build_object('code', 'WEIGHTS_NOT_100', 'field', 'required_subjects', 'sum', wsum); end if;
  end if;
  return jsonb_build_object('problems', problems, 'subjects', subjects, 'weights_sum', wsum);
end $fn$;

-- The fingerprint a stored result will cite.
create or replace function quizbox_league.policy_fingerprint(p jsonb, p_effective date) returns text language sql immutable set search_path = '' as $fn$
  select encode(sha256(convert_to(p::text || '|' || p_effective::text, 'UTF8')), 'hex')
$fn$;

-- The version of a policy that applies on a date (null when none). Private: the readers and, later, the scoring functions use it.
create or replace function quizbox_league.policy_active_version(p_market uuid, p_code text, p_on date) returns quizbox_league.scoring_policy_versions language sql stable security definer set search_path = '' as $fn$
  select v.* from quizbox_league.scoring_policies pol join quizbox_league.scoring_policy_versions v on v.policy_id = pol.id
   where pol.market_id = p_market and pol.code = p_code and v.status = 'APPROVED' and v.effective_from <= p_on and (pol.retired_on is null or p_on < pol.retired_on)
   order by v.effective_from desc, v.version_no desc limit 1
$fn$;

create or replace function quizbox_league.policy_version_json(v quizbox_league.scoring_policy_versions, p_admin boolean) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object('version_id', v.id, 'policy_id', v.policy_id, 'version_no', v.version_no, 'status', v.status, 'effective_from', v.effective_from, 'parameters', v.parameters, 'content_hash', v.content_hash,
                            'decided_at', v.decided_at)
         || case when p_admin then jsonb_build_object('drafted_by', v.drafted_by, 'contributors', to_jsonb(v.contributors), 'decided_by', v.decided_by, 'decision_note', v.decision_note) else '{}'::jsonb end
$fn$;

create or replace function quizbox_league.policy_event(p_policy uuid, p_version uuid, p_event text, p_note text, p_details jsonb default '{}') returns void language sql security definer set search_path = '' as $fn$
  insert into quizbox_league.scoring_policy_events(policy_id, version_id, event, actor_user_id, note, details) values (p_policy, p_version, p_event, auth.uid(), p_note, coalesce(p_details, '{}'::jsonb))
$fn$;

create or replace function quizbox_league.require_policy_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator functions
create or replace function public.league_policy_create(p_market uuid, p_code text, p_name text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies;
begin
  perform quizbox_league.require_policy_admin();
  if not exists (select 1 from public.markets where id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9_-]{1,39}$' then raise exception 'LG_POLICY_CODE_INVALID' using errcode = '22023'; end if;
  if p_name is null or btrim(p_name) = '' then raise exception 'LG_NAME_REQUIRED' using errcode = '22023'; end if;
  insert into quizbox_league.scoring_policies(market_id, code, name, created_by) values (p_market, p_code, btrim(p_name), auth.uid()) returning * into pol;
  perform quizbox_league.policy_event(pol.id, null, 'CREATED', null, jsonb_build_object('code', pol.code));
  perform quizbox_core.audit('league.policy_create', 'league_scoring_policy', pol.id, jsonb_build_object('market_id', p_market, 'code', pol.code));
  return jsonb_build_object('policy_id', pol.id, 'market_id', pol.market_id, 'code', pol.code, 'name', pol.name);
end $fn$;

-- A new draft version of a policy. Parameters you leave out take the defaults of schema version 1 (level_codes and required_subjects have none: they are required before approval).
create or replace function public.league_policy_draft(p_policy uuid, p_parameters jsonb, p_effective_from date, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies; v quizbox_league.scoring_policy_versions; merged jsonb; prob jsonb; nxt int;
begin
  perform quizbox_league.require_policy_admin();
  select * into pol from quizbox_league.scoring_policies where id = p_policy for update;
  if not found then raise exception 'LG_POLICY_NOT_FOUND' using errcode = 'P0002'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  if p_effective_from is null then raise exception 'LG_EFFECTIVE_DATE_REQUIRED' using errcode = '22023'; end if;
  if exists (select 1 from quizbox_league.scoring_policy_versions x where x.policy_id = p_policy and x.status = 'DRAFT') then raise exception 'LG_POLICY_DRAFT_OPEN' using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || coalesce(case when jsonb_typeof(p_parameters) = 'object' then p_parameters end, '{}'::jsonb);
  prob := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(prob) > 0 then raise exception 'LG_POLICY_SHAPE: %', prob::text using errcode = '22023'; end if;
  select coalesce(max(version_no), 0) + 1 into nxt from quizbox_league.scoring_policy_versions where policy_id = p_policy;
  insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values (p_policy, nxt, merged, p_effective_from, auth.uid(), array[auth.uid()]) returning * into v;
  perform quizbox_league.policy_event(p_policy, v.id, 'DRAFTED', p_note, jsonb_build_object('version_no', nxt, 'effective_from', p_effective_from));
  perform quizbox_core.audit('league.policy_draft', 'league_scoring_policy', p_policy, jsonb_build_object('version_id', v.id, 'version_no', nxt, 'effective_from', p_effective_from));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- Edit a DRAFT. The editor joins the contributors, so the editor cannot approve it either. Parameters you pass replace the draft's parameters (merged over the defaults); the date is kept when null.
create or replace function public.league_policy_revise(p_version uuid, p_parameters jsonb, p_effective_from date default null, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; merged jsonb; prob jsonb;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_IMMUTABLE: a % version cannot change', v.status using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || coalesce(case when jsonb_typeof(p_parameters) = 'object' then p_parameters end, '{}'::jsonb);
  prob := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(prob) > 0 then raise exception 'LG_POLICY_SHAPE: %', prob::text using errcode = '22023'; end if;
  update quizbox_league.scoring_policy_versions set parameters = merged, effective_from = coalesce(p_effective_from, effective_from), updated_at = now(),
         contributors = case when auth.uid() = any (contributors) then contributors else contributors || auth.uid() end
   where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'EDITED', p_note, jsonb_build_object('version_no', v.version_no, 'effective_from', v.effective_from));
  perform quizbox_core.audit('league.policy_revise', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- The dry run: everything approval would check, and what it would replace, WITHOUT writing anything (no row, no event, no audit entry). Works on a version in any status.
create or replace function public.league_policy_dry_run(p_version uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; chk jsonb; shape jsonb; problems jsonb; sup quizbox_league.scoring_policy_versions; today date := (now() at time zone 'UTC')::date; later date;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  shape := quizbox_league.policy_shape_problems(v.parameters);
  chk := quizbox_league.policy_content_check(v.parameters);
  problems := shape || (chk -> 'problems');
  select max(x.effective_from) into later from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED' and x.id <> v.id;
  if v.status = 'DRAFT' then
    if v.effective_from < today then problems := problems || jsonb_build_object('code', 'EFFECTIVE_DATE_IN_PAST', 'field', 'effective_from', 'today', today); end if;
    if later is not null and v.effective_from <= later then problems := problems || jsonb_build_object('code', 'EFFECTIVE_DATE_NOT_AFTER_APPROVED', 'field', 'effective_from', 'latest_approved', later); end if;
  end if;
  select x.* into sup from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED' and x.id <> v.id and x.effective_from < v.effective_from order by x.effective_from desc limit 1;
  return jsonb_build_object('version_id', v.id, 'policy_id', v.policy_id, 'version_no', v.version_no, 'status', v.status, 'effective_from', v.effective_from,
    'problems', problems, 'subjects', chk -> 'subjects', 'weights_sum', chk -> 'weights_sum',
    'sample_cap', v.parameters -> 'sample_cap',
    'would_supersede', case when sup.id is null then null else jsonb_build_object('version_id', sup.id, 'version_no', sup.version_no, 'effective_from', sup.effective_from) end,
    'fingerprint_if_approved', quizbox_league.policy_fingerprint(v.parameters, v.effective_from),
    'caller_may_approve', (v.status = 'DRAFT' and not (auth.uid() = any (v.contributors))),
    'approvable', (v.status = 'DRAFT' and jsonb_array_length(problems) = 0 and not (auth.uid() = any (v.contributors))));
end $fn$;

create or replace function public.league_policy_approve(p_version uuid, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; chk jsonb; problems jsonb; today date := (now() at time zone 'UTC')::date; later date; h text;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id for update;                                        -- one decision at a time per policy
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_NOT_DRAFT: this version is already %', v.status using errcode = '55000'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  if auth.uid() = any (v.contributors) then raise exception 'LG_SELF_APPROVAL: a different administrator must approve a version you drafted or edited' using errcode = '42501'; end if;
  problems := quizbox_league.policy_shape_problems(v.parameters);
  chk := quizbox_league.policy_content_check(v.parameters);
  problems := problems || (chk -> 'problems');
  if jsonb_array_length(problems) > 0 then raise exception 'LG_POLICY_INVALID: %', problems::text using errcode = '22023'; end if;
  if v.effective_from < today then raise exception 'LG_EFFECTIVE_DATE_IN_PAST: % is before today (UTC)', v.effective_from using errcode = '22023'; end if;
  select max(x.effective_from) into later from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED';
  if later is not null and v.effective_from <= later then raise exception 'LG_EFFECTIVE_DATE_NOT_AFTER_APPROVED: % must be after %', v.effective_from, later using errcode = '22023'; end if;
  h := quizbox_league.policy_fingerprint(v.parameters, v.effective_from);
  update quizbox_league.scoring_policy_versions set status = 'APPROVED', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), ''), content_hash = h, updated_at = now()
   where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'APPROVED', p_note, jsonb_build_object('version_no', v.version_no, 'effective_from', v.effective_from, 'content_hash', h));
  perform quizbox_core.audit('league.policy_approve', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'effective_from', v.effective_from, 'content_hash', h));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

create or replace function public.league_policy_reject(p_version uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions;
begin
  perform quizbox_league.require_policy_admin();
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_NOT_DRAFT: this version is already %', v.status using errcode = '55000'; end if;
  update quizbox_league.scoring_policy_versions set status = 'REJECTED', decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_reason), updated_at = now() where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'REJECTED', p_reason, jsonb_build_object('version_no', v.version_no));
  perform quizbox_core.audit('league.policy_reject', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- Retire a policy from a date (not before today): from then on no version of it applies. The history and every approved version stay. Done once.
create or replace function public.league_policy_retire(p_policy uuid, p_on date, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies; today date := (now() at time zone 'UTC')::date;
begin
  perform quizbox_league.require_policy_admin();
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if p_on is null or p_on < today then raise exception 'LG_RETIRE_DATE_INVALID' using errcode = '22023'; end if;
  select * into pol from quizbox_league.scoring_policies where id = p_policy for update;
  if not found then raise exception 'LG_POLICY_NOT_FOUND' using errcode = 'P0002'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  update quizbox_league.scoring_policies set retired_on = p_on, retired_by = auth.uid() where id = p_policy returning * into pol;
  perform quizbox_league.policy_event(p_policy, null, 'RETIRED', p_reason, jsonb_build_object('retired_on', p_on));
  perform quizbox_core.audit('league.policy_retire', 'league_scoring_policy', p_policy, jsonb_build_object('retired_on', p_on));
  return jsonb_build_object('policy_id', pol.id, 'retired_on', pol.retired_on);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- The policy that applies on a date (today by default): any market member may read it, because anyone contesting a ranking must be able to see the rule. Approved versions only; null when none applies.
-- Who drafted and approved it, and the decision note, are shown to administrators only.
create or replace function public.league_policy_active(p_market uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  v := quizbox_league.policy_active_version(p_market, p_code, d);
  if v.id is null then return null; end if;
  return quizbox_league.policy_version_json(v, quizbox_league.is_admin()) || jsonb_build_object('code', p_code, 'applies_on', d);
end $fn$;

-- The policies of a market with their versions. Administrators see drafts and rejected versions and who acted; market members see approved versions only.
create or replace function public.league_policy_list(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare adm boolean;
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  adm := quizbox_league.is_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('policy_id', pol.id, 'code', pol.code, 'name', pol.name, 'retired_on', pol.retired_on,
           'versions', coalesce((select jsonb_agg(quizbox_league.policy_version_json(v, adm) order by v.version_no) from quizbox_league.scoring_policy_versions v
                                  where v.policy_id = pol.id and (adm or v.status = 'APPROVED')), '[]'::jsonb)) order by pol.code)
                     from quizbox_league.scoring_policies pol where pol.market_id = p_market), '[]'::jsonb);
end $fn$;

-- The history of a policy (administrators only).
create or replace function public.league_policy_events(p_policy uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('seq', e.seq, 'event', e.event, 'version_id', e.version_id, 'actor_user_id', e.actor_user_id, 'note', e.note, 'details', e.details, 'at', e.at) order by e.seq)
                     from quizbox_league.scoring_policy_events e where e.policy_id = p_policy), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_policy_on(), quizbox_league.require_policy_admin(), quizbox_league.policy_version_guard(), quizbox_league.policy_guard(), quizbox_league.policy_event_guard(),
  quizbox_league.policy_defaults(), quizbox_league.policy_extension_keys(), quizbox_league.policy_extension_defaults(), quizbox_league.policy_extension_problems(jsonb), quizbox_league.policy_num(jsonb, text), quizbox_league.policy_shape_problems(jsonb), quizbox_league.policy_content_check(jsonb), quizbox_league.policy_fingerprint(jsonb, date),
  quizbox_league.policy_active_version(uuid, text, date), quizbox_league.policy_version_json(quizbox_league.scoring_policy_versions, boolean), quizbox_league.policy_event(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.league_policy_create(uuid, text, text), public.league_policy_draft(uuid, jsonb, date, text), public.league_policy_revise(uuid, jsonb, date, text), public.league_policy_dry_run(uuid),
  public.league_policy_approve(uuid, text), public.league_policy_reject(uuid, text), public.league_policy_retire(uuid, date, text), public.league_policy_active(uuid, text, date), public.league_policy_list(uuid),
  public.league_policy_events(uuid) from public, anon, authenticated;
grant execute on function public.league_policy_create(uuid, text, text), public.league_policy_draft(uuid, jsonb, date, text), public.league_policy_revise(uuid, jsonb, date, text), public.league_policy_dry_run(uuid),
  public.league_policy_approve(uuid, text), public.league_policy_reject(uuid, text), public.league_policy_retire(uuid, date, text), public.league_policy_active(uuid, text, date), public.league_policy_list(uuid),
  public.league_policy_events(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
