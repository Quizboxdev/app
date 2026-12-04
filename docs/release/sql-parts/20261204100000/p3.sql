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
