-- QuizBox Academic League, Phase 01 (slice A): market and academic hierarchy foundation.
-- Adds, in a NEW private schema quizbox_league (no browser can read a table; browsers call public.league_* functions only):
--   * regions and districts per market, and a mapping from each school (institution) to its region and district (today these are free text);
--   * academic periods (year and term) per market;
--   * learner enrolments: one row per learner per school, class and level for a date range, so the cohort a learner belonged to on any date is unambiguous and history is never rewritten.
-- It does NOT touch any existing table, function or policy. It ships OFF behind flags.league_hierarchy; with the flag off every function refuses (QB_FEATURE_DISABLED) and nothing else changes.
-- Backfill of enrolments from existing class and level history is a later slice (see docs/academic-league/MIGRATION_REGISTER.md, M2). Region and district text on institutions is left as is.
-- Decisions taken as defaults pending owner review (docs/academic-league/PHASE_01_DESIGN.md): private schema plus RPCs (OD-05); region and district entities mapped from existing text (OD-06).
-- Rollback: supabase/rollback/league_hierarchy_foundation.sql
begin;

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

-- ---------------------------------------------------------------------------------------------------------------------------------- helpers
create or replace function quizbox_league.require_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_hierarchy'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.status::text) = 'active') then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

create or replace function quizbox_league.is_admin() returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce(public.qb_challenge_admin(), false)
$fn$;

-- Verified school staff: an active teacher, administrator or owner membership of a school that QuizBox staff have verified.
create or replace function quizbox_league.staff_of(p_institution uuid, p_user uuid default auth.uid()) returns boolean language sql stable security definer set search_path = '' as $fn$
  select p_institution is not null and p_user is not null and exists (
    select 1 from public.institution_memberships m join public.institutions i on i.id = m.institution_id
     where m.institution_id = p_institution and m.user_id = p_user and lower(m.status::text) = 'active'
       and lower(m.role::text) in ('teacher', 'admin', 'owner') and i.verified_at is not null and lower(coalesce(i.status::text, 'active')) = 'active')
$fn$;

create or replace function quizbox_league.is_student_member(p_institution uuid, p_learner uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select p_institution is not null and exists (
    select 1 from public.institution_memberships m where m.institution_id = p_institution and m.user_id = p_learner and lower(m.status::text) = 'active' and lower(m.role::text) = 'student')
$fn$;

-- Market isolation: administrators, and users who hold an active membership of that market.
create or replace function quizbox_league.market_ok(p_market uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select p_market is not null and (quizbox_league.is_admin() or exists (select 1 from public.user_market_memberships u where u.user_id = auth.uid() and u.market_id = p_market and u.active))
$fn$;

-- Whole-history visibility: the learner, an administrator, or a guardian whose consented link allows viewing progress. School staff see only rows of their own school.
create or replace function quizbox_league.sees_all(p_learner uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select auth.uid() is not null and (auth.uid() = p_learner or quizbox_league.is_admin() or coalesce(quizbox_core.relationship_allows(auth.uid(), p_learner, 'can_view_progress'), false))
$fn$;

create or replace function quizbox_league.norm_key(p_text text) returns text language sql immutable set search_path = '' as $fn$
  select nullif(btrim(regexp_replace(lower(btrim(coalesce(p_text, ''))), '[^a-z0-9]+', '-', 'g'), '-'), '')
$fn$;

create or replace function quizbox_league.enrolment_json(e quizbox_league.learner_enrolments) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'enrolment_id', e.id, 'learner_user_id', e.learner_user_id, 'market_id', e.market_id, 'institution_id', e.institution_id, 'class_id', e.class_id,
    'level_code', e.level_code, 'section', e.section, 'valid_from', e.valid_from, 'valid_to', e.valid_to, 'verification', e.verification, 'source', e.source, 'end_reason', e.end_reason,
    'region', (select jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name) from quizbox_league.institution_geo g join quizbox_league.regions r on r.id = g.region_id where g.institution_id = e.institution_id),
    'district', (select jsonb_build_object('id', d.id, 'key', d.key, 'name', d.name) from quizbox_league.institution_geo g join quizbox_league.districts d on d.id = g.district_id where g.institution_id = e.institution_id),
    'entered_period', (select jsonb_build_object('id', p.id, 'academic_year', p.academic_year, 'term', p.term) from quizbox_league.academic_periods p
                         where p.market_id = e.market_id and p.starts_on <= e.valid_from and e.valid_from < p.ends_on limit 1))
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- regions, districts, school mapping (administrators write; market members read)
create or replace function public.league_region_create(p_market uuid, p_name text, p_key text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare k text; r quizbox_league.regions;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  k := coalesce(quizbox_league.norm_key(p_key), quizbox_league.norm_key(p_name));
  if k is null then raise exception 'LG_NAME_REQUIRED' using errcode = '22023'; end if;
  insert into quizbox_league.regions(market_id, key, name) values (p_market, k, btrim(p_name)) returning * into r;
  perform quizbox_core.audit('league.region_create', 'league_region', r.id, jsonb_build_object('market_id', p_market, 'key', k));
  return jsonb_build_object('id', r.id, 'market_id', r.market_id, 'key', r.key, 'name', r.name);
end $fn$;

create or replace function public.league_district_create(p_region uuid, p_name text, p_key text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare k text; d quizbox_league.districts;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not exists (select 1 from quizbox_league.regions where id = p_region) then raise exception 'LG_REGION_NOT_FOUND' using errcode = 'P0002'; end if;
  k := coalesce(quizbox_league.norm_key(p_key), quizbox_league.norm_key(p_name));
  if k is null then raise exception 'LG_NAME_REQUIRED' using errcode = '22023'; end if;
  insert into quizbox_league.districts(region_id, key, name) values (p_region, k, btrim(p_name)) returning * into d;
  perform quizbox_core.audit('league.district_create', 'league_district', d.id, jsonb_build_object('region_id', p_region, 'key', k));
  return jsonb_build_object('id', d.id, 'region_id', d.region_id, 'key', d.key, 'name', d.name);
end $fn$;

create or replace function public.league_regions(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name,
      'districts', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'key', d.key, 'name', d.name) order by d.name) from quizbox_league.districts d where d.region_id = r.id and d.is_active), '[]'::jsonb)) order by r.name)
    from quizbox_league.regions r where r.market_id = p_market and r.is_active), '[]'::jsonb);
end $fn$;

create or replace function public.league_geo_set(p_institution uuid, p_region uuid, p_district uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare r quizbox_league.regions;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not exists (select 1 from public.institutions where id = p_institution) then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into r from quizbox_league.regions where id = p_region;
  if not found then raise exception 'LG_REGION_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_district is not null and not exists (select 1 from quizbox_league.districts where id = p_district and region_id = p_region) then raise exception 'LG_DISTRICT_NOT_IN_REGION' using errcode = '22023'; end if;
  insert into quizbox_league.institution_geo(institution_id, market_id, region_id, district_id, source, mapped_by)
  values (p_institution, r.market_id, p_region, p_district, 'ADMIN', auth.uid())
  on conflict (institution_id) do update set market_id = excluded.market_id, region_id = excluded.region_id, district_id = excluded.district_id, source = 'ADMIN', mapped_by = auth.uid(), mapped_at = now();
  perform quizbox_core.audit('league.geo_set', 'institution', p_institution, jsonb_build_object('market_id', r.market_id, 'region_id', p_region, 'district_id', p_district));
  return jsonb_build_object('institution_id', p_institution, 'market_id', r.market_id, 'region_id', p_region, 'district_id', p_district);
end $fn$;

-- Owner review step for the free-text region and district values on schools: shows what geo_apply would create, without writing anything.
create or replace function public.league_geo_preview(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'schools_to_map', (select count(*) from public.institutions i where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is not null),
    'schools_without_region_text', (select count(*) from public.institutions i where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is null),
    'regions', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'name', n, 'schools', c, 'spellings', s, 'exists', exists (select 1 from quizbox_league.regions r where r.market_id = p_market and r.key = k)) order by k)
        from (select quizbox_league.norm_key(i.region) k, mode() within group (order by btrim(i.region)) n, count(*) c, count(distinct btrim(i.region)) s
                from public.institutions i where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is not null group by 1) x), '[]'::jsonb),
    'districts', coalesce((select jsonb_agg(jsonb_build_object('region_key', rk, 'key', k, 'name', n, 'schools', c, 'spellings', s) order by rk, k)
        from (select quizbox_league.norm_key(i.region) rk, quizbox_league.norm_key(i.district) k, mode() within group (order by btrim(i.district)) n, count(*) c, count(distinct btrim(i.district)) s
                from public.institutions i where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is not null and quizbox_league.norm_key(i.district) is not null group by 1, 2) x), '[]'::jsonb));
end $fn$;

-- Creates the regions and districts found in school text and maps each unmapped school (idempotent; never overwrites a mapping an administrator set). Needs p_confirm = true.
create or replace function public.league_geo_apply(p_market uuid, p_confirm boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare nr int; nd int; nm int;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not coalesce(p_confirm, false) then raise exception 'LG_CONFIRMATION_REQUIRED' using errcode = '22023'; end if;
  if not exists (select 1 from public.markets where id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  insert into quizbox_league.regions(market_id, key, name)
  select p_market, k, n from (select quizbox_league.norm_key(i.region) k, mode() within group (order by btrim(i.region)) n from public.institutions i
        where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is not null group by 1) x
  on conflict (market_id, key) do nothing;
  get diagnostics nr = row_count;
  insert into quizbox_league.districts(region_id, key, name)
  select r.id, x.k, x.n from (select quizbox_league.norm_key(i.region) rk, quizbox_league.norm_key(i.district) k, mode() within group (order by btrim(i.district)) n from public.institutions i
        where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id) and quizbox_league.norm_key(i.region) is not null and quizbox_league.norm_key(i.district) is not null group by 1, 2) x
    join quizbox_league.regions r on r.market_id = p_market and r.key = x.rk
  on conflict (region_id, key) do nothing;
  get diagnostics nd = row_count;
  insert into quizbox_league.institution_geo(institution_id, market_id, region_id, district_id, source, mapped_by)
  select i.id, p_market, r.id, d.id, 'AUTO_TEXT', auth.uid() from public.institutions i
    join quizbox_league.regions r on r.market_id = p_market and r.key = quizbox_league.norm_key(i.region)
    left join quizbox_league.districts d on d.region_id = r.id and d.key = quizbox_league.norm_key(i.district)
   where not exists (select 1 from quizbox_league.institution_geo g where g.institution_id = i.id)
  on conflict (institution_id) do nothing;
  get diagnostics nm = row_count;
  perform quizbox_core.audit('league.geo_apply', 'market', p_market, jsonb_build_object('regions_created', nr, 'districts_created', nd, 'schools_mapped', nm));
  return jsonb_build_object('regions_created', nr, 'districts_created', nd, 'schools_mapped', nm);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- academic periods
create or replace function public.league_period_create(p_market uuid, p_academic_year text, p_term int, p_starts_on date, p_ends_on date) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare p quizbox_league.academic_periods;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values (p_market, p_academic_year, p_term, p_starts_on, p_ends_on) returning * into p;
  perform quizbox_core.audit('league.period_create', 'league_period', p.id, jsonb_build_object('market_id', p_market, 'academic_year', p_academic_year, 'term', p_term));
  return jsonb_build_object('id', p.id, 'market_id', p.market_id, 'academic_year', p.academic_year, 'term', p.term, 'starts_on', p.starts_on, 'ends_on', p.ends_on);
end $fn$;

create or replace function public.league_periods(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'academic_year', p.academic_year, 'term', p.term, 'starts_on', p.starts_on, 'ends_on', p.ends_on) order by p.starts_on)
    from quizbox_league.academic_periods p where p.market_id = p_market), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- enrolments
-- Shared by enrol, transfer and promote. Checks who may act, that the class belongs to the school, and decides how far the school link is proven.
create or replace function quizbox_league.open_enrolment(p_learner uuid, p_institution uuid, p_class uuid, p_level text, p_section text, p_from date, p_market uuid, p_source text, p_verification text)
returns quizbox_league.learner_enrolments language plpgsql security definer set search_path = '' as $fn$
declare adm boolean := quizbox_league.is_admin(); v text; m uuid; c record; e quizbox_league.learner_enrolments;
begin
  if not exists (select 1 from public.profiles where id = p_learner) then raise exception 'LG_LEARNER_NOT_FOUND' using errcode = 'P0002'; end if;
  if not (adm or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_institution is not null and not exists (select 1 from public.institutions where id = p_institution) then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.academic_levels where code = p_level and is_active) then raise exception 'LG_LEVEL_UNKNOWN' using errcode = '22023'; end if;
  if p_class is not null then
    select id, institution_id, grade_code into c from public.classes where id = p_class;
    if not found or c.institution_id is distinct from p_institution then raise exception 'LG_CLASS_NOT_IN_SCHOOL' using errcode = '22023'; end if;
    if c.grade_code is not null and upper(c.grade_code) <> upper(p_level) then raise exception 'LG_CLASS_LEVEL_MISMATCH' using errcode = '22023'; end if;
  end if;
  -- Staff may only place learners who are already active student members of their school; only administrators may place anyone else.
  if not adm and not quizbox_league.is_student_member(p_institution, p_learner) then raise exception 'LG_LEARNER_NOT_MEMBER' using errcode = '42501'; end if;
  m := coalesce(p_market, (select g.market_id from quizbox_league.institution_geo g where g.institution_id = p_institution));
  if m is null then raise exception 'LG_MARKET_UNKNOWN' using errcode = '22023'; end if;
  if p_institution is not null and exists (select 1 from quizbox_league.institution_geo g where g.institution_id = p_institution and g.market_id <> m) then raise exception 'LG_MARKET_MISMATCH' using errcode = '22023'; end if;
  v := case when p_institution is not null and quizbox_league.is_student_member(p_institution, p_learner) then 'VERIFIED' else 'SELF_DECLARED' end;
  if adm and p_verification is not null then v := p_verification; end if;
  insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, section, valid_from, verification, source, created_by)
  values (p_learner, m, p_institution, p_class, p_level, nullif(btrim(p_section), ''), p_from, v, p_source, auth.uid()) returning * into e;
  return e;
end $fn$;

create or replace function public.league_enrol(p_learner uuid, p_institution uuid, p_class uuid, p_level text, p_section text default null, p_from date default null, p_market uuid default null, p_verification text default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  e := quizbox_league.open_enrolment(p_learner, p_institution, p_class, p_level, p_section, coalesce(p_from, current_date), p_market, case when quizbox_league.is_admin() then 'ADMIN' else 'SCHOOL_STAFF' end, p_verification);
  perform quizbox_core.audit('league.enrol', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'institution', p_institution, 'level', p_level, 'verification', e.verification));
  return quizbox_league.enrolment_json(e);
end $fn$;

create or replace function quizbox_league.close_current(p_learner uuid, p_on date, p_reason text) returns quizbox_league.learner_enrolments language plpgsql security definer set search_path = '' as $fn$
declare cur quizbox_league.learner_enrolments;
begin
  select * into cur from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null for update;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if p_on <= cur.valid_from then raise exception 'LG_DATE_BEFORE_START' using errcode = '22023'; end if;
  update quizbox_league.learner_enrolments set valid_to = p_on, end_reason = p_reason, ended_by = auth.uid(), ended_at = now() where id = cur.id returning * into cur;
  return cur;
end $fn$;

-- Moves a learner to another school. The old row is closed, never changed, so results from the old school stay with the old school.
-- Allowed for administrators and for staff of the RECEIVING school (who must already hold the learner as an active student member).
create or replace function public.league_transfer(p_learner uuid, p_institution uuid, p_class uuid, p_level text default null, p_section text default null, p_on date default null, p_market uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); old quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  if p_institution is null then raise exception 'LG_SCHOOL_REQUIRED' using errcode = '22023'; end if;
  select * into old from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if old.institution_id is not distinct from p_institution then raise exception 'LG_SAME_SCHOOL' using errcode = '22023'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  perform quizbox_league.close_current(p_learner, d, 'TRANSFER');
  e := quizbox_league.open_enrolment(p_learner, p_institution, p_class, coalesce(p_level, old.level_code), p_section, d, p_market, 'TRANSFER', null);
  perform quizbox_core.audit('league.transfer', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'from_institution', old.institution_id, 'to_institution', p_institution, 'on', d));
  return quizbox_league.enrolment_json(e);
end $fn$;

-- Moves a learner to a later level in the same school (for example Basic 7 to Basic 8). The old row is closed; achievements stay attached to the old cohort.
create or replace function public.league_promote(p_learner uuid, p_to_level text, p_section text default null, p_class uuid default null, p_on date default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); old quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments; a int; b int;
begin
  perform quizbox_league.require_on();
  select * into old from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(old.institution_id)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select sequence_no into a from public.academic_levels where code = old.level_code;
  select sequence_no into b from public.academic_levels where code = p_to_level and is_active;
  if b is null then raise exception 'LG_LEVEL_UNKNOWN' using errcode = '22023'; end if;
  if a is null or b <= a then raise exception 'LG_NOT_A_PROMOTION' using errcode = '22023'; end if;
  perform quizbox_league.close_current(p_learner, d, 'PROMOTION');
  e := quizbox_league.open_enrolment(p_learner, old.institution_id, p_class, p_to_level, p_section, d, old.market_id, 'PROMOTION', case when quizbox_league.is_admin() then old.verification else null end);
  perform quizbox_core.audit('league.promote', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'from_level', old.level_code, 'to_level', p_to_level, 'on', d));
  return quizbox_league.enrolment_json(e);
end $fn$;

-- Ends the current enrolment without opening another (learner left, or an entry was wrong). Wrong entries are corrected by ending them as CORRECTION and enrolling again, never by editing.
create or replace function public.league_end_enrolment(p_learner uuid, p_reason text, p_on date default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare cur quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  if p_reason not in ('WITHDRAWN', 'CORRECTION') then raise exception 'LG_REASON_INVALID' using errcode = '22023'; end if;
  select * into cur from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(cur.institution_id)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  e := quizbox_league.close_current(p_learner, coalesce(p_on, current_date), p_reason);
  perform quizbox_core.audit('league.end_enrolment', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'reason', p_reason));
  return quizbox_league.enrolment_json(e);
end $fn$;

-- The cohort a learner belonged to on a date. Returns null when there was none, or when the caller may not see it.
create or replace function public.league_cohort_at(p_learner uuid, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  select * into e from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_from <= d and d < coalesce(valid_to, 'infinity'::date);
  if not found then return null; end if;
  if not (quizbox_league.sees_all(p_learner) or quizbox_league.staff_of(e.institution_id)) then return null; end if;
  return quizbox_league.enrolment_json(e) || jsonb_build_object('cohort_key', concat_ws(':', e.market_id, coalesce(e.institution_id::text, 'none'), e.level_code,
    (select p.academic_year || '-T' || p.term from quizbox_league.academic_periods p where p.market_id = e.market_id and p.starts_on <= d and d < p.ends_on limit 1)));
end $fn$;

create or replace function public.league_enrolment_history(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare all_rows boolean;
begin
  perform quizbox_league.require_on();
  all_rows := quizbox_league.sees_all(p_learner);
  return coalesce((select jsonb_agg(quizbox_league.enrolment_json(e) order by e.valid_from)
                     from quizbox_league.learner_enrolments e where e.learner_user_id = p_learner and (all_rows or quizbox_league.staff_of(e.institution_id))), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'quizbox_league' or (n.nspname = 'public' and p.proname like 'league\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function public.league_region_create(uuid, text, text), public.league_district_create(uuid, text, text), public.league_regions(uuid), public.league_geo_set(uuid, uuid, uuid),
  public.league_geo_preview(uuid), public.league_geo_apply(uuid, boolean), public.league_period_create(uuid, text, int, date, date), public.league_periods(uuid),
  public.league_enrol(uuid, uuid, uuid, text, text, date, uuid, text), public.league_transfer(uuid, uuid, uuid, text, text, date, uuid), public.league_promote(uuid, text, text, uuid, date),
  public.league_end_enrolment(uuid, text, date), public.league_cohort_at(uuid, date), public.league_enrolment_history(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
