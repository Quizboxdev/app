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
