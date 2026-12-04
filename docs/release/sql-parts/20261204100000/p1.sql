-- QuizBox Academic League, Phase 01 (slice A): market and academic hierarchy foundation.
-- Adds, in a NEW private schema quizbox_league (no browser can read a table; browsers call public.league_* functions only):
--   * regions and districts per market, and a mapping from each school (institution) to its region and district (today these are free text);
--   * academic periods (year and term) per market;
--   * learner enrolments: one row per learner per school, class and level for a date range, so the cohort a learner belonged to on any date is unambiguous and history is never rewritten.
-- It does NOT touch any existing table, function or policy. It ships OFF behind flags.league_hierarchy; with the flag off every function refuses (QB_FEATURE_DISABLED) and nothing else changes.
-- Backfill of enrolments from existing class and level history is a later slice (see docs/academic-league/MIGRATION_REGISTER.md, M2). Region and district text on institutions is left as is.
-- Decisions taken as defaults pending owner review (docs/academic-league/PHASE_01_DESIGN.md): private schema plus RPCs (OD-05); region and district entities mapped from existing text (OD-06).
-- Rollback: supabase/rollback/league_hierarchy_foundation.sql


create schema if not exists quizbox_league;
revoke all on schema quizbox_league from public, anon, authenticated;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_hierarchy', 'false', 'Academic League: regions, districts, academic periods and learner enrolment history')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- tables
create table if not exists quizbox_league.regions (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  key text not null check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(key) <= 80),
  name text not null check (length(btrim(name)) between 2 and 120),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (market_id, key),
  unique (id, market_id)
);

create table if not exists quizbox_league.districts (
  id uuid primary key default gen_random_uuid(),
  region_id uuid not null references quizbox_league.regions(id),
  key text not null check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(key) <= 80),
  name text not null check (length(btrim(name)) between 2 and 120),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (region_id, key),
  unique (id, region_id)
);

-- One row per school: which market, region and district it belongs to. Changes are recorded in the audit log.
create table if not exists quizbox_league.institution_geo (
  institution_id uuid primary key references public.institutions(id),
  market_id uuid not null references public.markets(id),
  region_id uuid,
  district_id uuid,
  source text not null check (source in ('AUTO_TEXT', 'ADMIN')),
  mapped_by uuid references public.profiles(id),
  mapped_at timestamptz not null default now(),
  foreign key (region_id, market_id) references quizbox_league.regions(id, market_id),
  foreign key (district_id, region_id) references quizbox_league.districts(id, region_id),
  check (district_id is null or region_id is not null)
);

create table if not exists quizbox_league.academic_periods (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  academic_year text not null check (academic_year ~ '^[0-9]{4}(/[0-9]{4})?$'),
  term smallint not null check (term between 1 and 4),
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  unique (market_id, academic_year, term),
  check (ends_on > starts_on)
);

-- A learner's place in the hierarchy for the half-open date range [valid_from, valid_to). valid_to is null while it is current.
-- institution_id is null for a learner with no school; verification says whether the school link is proven, so an unproven school can never be represented as verified.
create table if not exists quizbox_league.learner_enrolments (
  id uuid primary key default gen_random_uuid(),
  learner_user_id uuid not null references public.profiles(id),
  market_id uuid not null references public.markets(id),
  institution_id uuid references public.institutions(id),
  class_id uuid references public.classes(id),
  level_code text not null references public.academic_levels(code),
  section text check (section is null or length(btrim(section)) between 1 and 20),
  valid_from date not null,
  valid_to date,
  verification text not null check (verification in ('VERIFIED', 'SELF_DECLARED', 'RECONSTRUCTED')),
  source text not null check (source in ('ADMIN', 'SCHOOL_STAFF', 'TRANSFER', 'PROMOTION', 'BACKFILL')),
  end_reason text check (end_reason in ('TRANSFER', 'PROMOTION', 'WITHDRAWN', 'CORRECTION')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  ended_by uuid references public.profiles(id),
  ended_at timestamptz,
  check (valid_to is null or valid_to > valid_from),
  check ((valid_to is null) = (end_reason is null)),
  check (verification <> 'VERIFIED' or institution_id is not null)
);
create unique index if not exists learner_enrolments_one_current on quizbox_league.learner_enrolments (learner_user_id) where valid_to is null;
create index if not exists learner_enrolments_learner on quizbox_league.learner_enrolments (learner_user_id, valid_from);
create index if not exists learner_enrolments_school_level on quizbox_league.learner_enrolments (institution_id, level_code, valid_from);

do $$ declare t text; begin
  foreach t in array array['regions', 'districts', 'institution_geo', 'academic_periods', 'learner_enrolments'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------- guards
-- Enrolment history is never rewritten: a row can only be closed once (setting valid_to, end_reason, ended_by, ended_at); nothing is deleted; two rows of one learner can never overlap.
create or replace function quizbox_league.enrolment_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
  if tg_op = 'UPDATE' then
    if old.valid_to is not null then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
    if (to_jsonb(new) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') is distinct from (to_jsonb(old) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') then
      raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000';
    end if;
  end if;
  if exists (select 1 from quizbox_league.learner_enrolments e
              where e.learner_user_id = new.learner_user_id and e.id <> new.id
                and e.valid_from < coalesce(new.valid_to, 'infinity'::date) and new.valid_from < coalesce(e.valid_to, 'infinity'::date)) then
    raise exception 'LG_ENROLMENT_OVERLAP' using errcode = '23P01';
  end if;
  return new;
end $fn$;
drop trigger if exists learner_enrolments_guard on quizbox_league.learner_enrolments;
create trigger learner_enrolments_guard before insert or update or delete on quizbox_league.learner_enrolments for each row execute function quizbox_league.enrolment_guard();

create or replace function quizbox_league.period_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if exists (select 1 from quizbox_league.academic_periods p where p.market_id = new.market_id and p.id <> new.id and p.starts_on < new.ends_on and new.starts_on < p.ends_on) then
    raise exception 'LG_PERIOD_OVERLAP' using errcode = '23P01';
  end if;
  return new;
end $fn$;
drop trigger if exists academic_periods_guard on quizbox_league.academic_periods;
create trigger academic_periods_guard before insert or update on quizbox_league.academic_periods for each row execute function quizbox_league.period_guard();
