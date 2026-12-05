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
