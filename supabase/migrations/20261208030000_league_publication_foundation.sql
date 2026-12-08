-- QuizBox Academic League, Phase 08: approved public leaderboard projections.
--
-- This is deliberately a snapshot boundary, not a live view over learner results.
-- Administrators prepare and approve a bounded projection, then explicitly publish it.
-- Public readers receive only the approved display name and ranking facts: no learner id,
-- school, class, email, raw evidence or private result document ever crosses the boundary.
-- Minor names require the existing learner_consent row to be granted; the existing
-- consent writer records the parent/teacher policy reference and audit actor.
begin;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_public_leaderboard_v1', 'false', 'Academic League: approved consent-filtered public leaderboard snapshots (needs hierarchy, ranking contract and stored results)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_public_leaderboard_v1' and scope_type = 'global');

create table if not exists quizbox_league.public_leaderboard_snapshots (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  period_id uuid not null references quizbox_league.academic_periods(id),
  policy_version_id uuid not null references quizbox_league.scoring_policy_versions(id),
  index_code text not null check (index_code in ('QMI','QPI','QCI','QCOI')),
  level_code text not null check (length(btrim(level_code)) between 1 and 30),
  category text not null check (category in ('MASTERY','PRACTICE','COMPETITION','CURRICULUM')),
  methodology_version text not null default 'league-ranking-v1',
  minimum_cohort integer not null default 10 check (minimum_cohort >= 1),
  eligible_count integer not null check (eligible_count >= 0),
  status text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','PUBLISHED','RETIRED')),
  notes text,
  created_by uuid not null references public.profiles(id),
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  published_at timestamptz
);
create index if not exists league_public_snapshot_lookup on quizbox_league.public_leaderboard_snapshots(market_id, level_code, category, index_code, status, published_at desc);

create table if not exists quizbox_league.public_leaderboard_rows (
  snapshot_id uuid not null references quizbox_league.public_leaderboard_snapshots(id) on delete cascade,
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  rank integer not null check (rank >= 1),
  display_name text not null check (length(btrim(display_name)) between 1 and 150),
  value numeric,
  total_seconds integer check (total_seconds is null or total_seconds >= 0),
  completed_at timestamptz,
  shared boolean not null default false,
  rank_movement integer,
  badge_code text,
  primary key (snapshot_id, learner_user_id)
);
create index if not exists league_public_rows_rank on quizbox_league.public_leaderboard_rows(snapshot_id, rank, learner_user_id);
alter table quizbox_league.public_leaderboard_snapshots enable row level security;
alter table quizbox_league.public_leaderboard_rows enable row level security;
revoke all on quizbox_league.public_leaderboard_snapshots, quizbox_league.public_leaderboard_rows from public, anon, authenticated;

create or replace function quizbox_league.require_public_leaderboard_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_public_leaderboard_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_ranking_contract'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

create or replace function quizbox_league.require_public_leaderboard_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_public_leaderboard_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

create or replace function quizbox_league.public_category_index(p_category text) returns text language plpgsql immutable set search_path = '' as $fn$
begin
  case upper(coalesce(btrim(p_category), ''))
    when 'MASTERY' then return 'QMI';
    when 'PRACTICE' then return 'QPI';
    when 'COMPETITION' then return 'QCI';
    when 'CURRICULUM' then return 'QCOI';
    else raise exception 'LG_PUBLIC_CATEGORY_UNAVAILABLE' using errcode = '22023';
  end case;
end $fn$;

create or replace function public.league_publication_prepare(
  p_version uuid, p_period uuid, p_level_code text, p_category text default 'MASTERY', p_notes text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare per record; ver record; pol record; idx text; sid uuid; eligible integer;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  idx := quizbox_league.public_category_index(p_category);
  if p_level_code is null or btrim(p_level_code) = '' then raise exception 'LG_LEVEL_REQUIRED' using errcode = '22023'; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if per.id is null then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into ver from quizbox_league.scoring_policy_versions where id = p_version and status = 'APPROVED';
  if ver.id is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = ver.policy_id;
  if pol.id is null or pol.market_id <> per.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;

  with eligible as (
    select distinct on (e.learner_user_id) e.learner_user_id
      from quizbox_league.learner_enrolments e
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and coalesce(sp.erased_at, null) is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where e.market_id = per.market_id and e.level_code = btrim(p_level_code) and e.verification = 'VERIFIED'
       and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
       and (not coalesce(sp.is_minor, false) or coalesce(lc.status, 'not_required') = 'granted')
       and coalesce(lc.status, 'not_required') <> 'withdrawn'
       and exists (
         select 1 from quizbox_league.index_results r
          where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = idx
            and r.learner_user_id = e.learner_user_id and r.status = 'OFFICIAL' and r.value is not null
            and r.revision_no = (select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id = r.policy_version_id and x.period_id = r.period_id and x.index_code = r.index_code and x.learner_user_id = r.learner_user_id)
       )
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ) select count(*)::integer into eligible from eligible;
  if eligible < 10 then raise exception 'LG_PUBLIC_COHORT_TOO_SMALL' using errcode = '22023'; end if;

  insert into quizbox_league.public_leaderboard_snapshots(market_id, period_id, policy_version_id, index_code, level_code, category, eligible_count, notes, created_by)
  values (per.market_id, p_period, p_version, idx, btrim(p_level_code), upper(btrim(p_category)), eligible, nullif(btrim(p_notes), ''), auth.uid()) returning id into sid;

  with eligible as (
    select distinct on (e.learner_user_id) e.learner_user_id
      from quizbox_league.learner_enrolments e
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where e.market_id = per.market_id and e.level_code = btrim(p_level_code) and e.verification = 'VERIFIED'
       and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
       and (not coalesce(sp.is_minor, false) or coalesce(lc.status, 'not_required') = 'granted') and coalesce(lc.status, 'not_required') <> 'withdrawn'
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ), latest as (
    select r.*, row_number() over (partition by r.learner_user_id order by r.revision_no desc) as revision
      from quizbox_league.index_results r where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = idx and r.status = 'OFFICIAL' and r.value is not null
  ), ranked as (
    select e.learner_user_id, l.value, l.total_seconds, l.completed_at,
           rank() over (order by l.value desc, l.total_seconds asc nulls last, l.completed_at asc nulls last) as rank,
           count(*) over (partition by l.value, l.total_seconds, l.completed_at) > 1 as shared
      from eligible e join latest l on l.learner_user_id = e.learner_user_id and l.revision = 1
  ), previous as (
    select pr.learner_user_id, pr.rank
      from quizbox_league.public_leaderboard_snapshots ps
      join quizbox_league.public_leaderboard_rows pr on pr.snapshot_id = ps.id
     where ps.market_id = per.market_id and ps.period_id = p_period and ps.level_code = btrim(p_level_code) and ps.category = upper(btrim(p_category)) and ps.index_code = idx and ps.status = 'PUBLISHED'
       and ps.published_at = (select max(old.published_at) from quizbox_league.public_leaderboard_snapshots old where old.market_id = per.market_id and old.period_id = p_period and old.level_code = btrim(p_level_code) and old.category = upper(btrim(p_category)) and old.index_code = idx and old.status = 'PUBLISHED')
  )
  insert into quizbox_league.public_leaderboard_rows(snapshot_id, learner_user_id, rank, display_name, value, total_seconds, completed_at, shared, rank_movement)
  select sid, r.learner_user_id, r.rank,
         case when coalesce(sp.is_minor, false)
              then split_part(btrim(p.full_name), ' ', 1) || case when position(' ' in btrim(p.full_name)) > 0 then ' ' || upper(left(regexp_replace(btrim(p.full_name), '^.*\s', ''), 1)) || '.' else '' end
              else left(coalesce(nullif(btrim(p.full_name), ''), 'Learner'), 150) end,
         r.value, r.total_seconds, r.completed_at, r.shared, case when old.rank is null then null else old.rank - r.rank end
    from ranked r join public.profiles p on p.id = r.learner_user_id join public.student_profiles sp on sp.user_id = r.learner_user_id
    left join previous old on old.learner_user_id = r.learner_user_id
   where r.rank <= 40;
  return jsonb_build_object('snapshot_id', sid, 'status', 'DRAFT', 'category', upper(btrim(p_category)), 'index', idx, 'eligible_count', eligible, 'rows', (select count(*) from quizbox_league.public_leaderboard_rows where snapshot_id = sid));
end $fn$;

create or replace function public.league_publication_approve(p_snapshot uuid, p_notes text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot for update;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status <> 'DRAFT' then raise exception 'LG_PUBLIC_SNAPSHOT_STATE' using errcode = '55000'; end if;
  update quizbox_league.public_leaderboard_snapshots set status = 'APPROVED', approved_by = auth.uid(), approved_at = now(), notes = coalesce(nullif(btrim(p_notes), ''), notes) where id = p_snapshot;
  return jsonb_build_object('snapshot_id', p_snapshot, 'status', 'APPROVED');
end $fn$;

create or replace function public.league_publication_publish(p_snapshot uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot for update;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status <> 'APPROVED' then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_APPROVED' using errcode = '55000'; end if;
  update quizbox_league.public_leaderboard_snapshots set status = 'RETIRED' where market_id = s.market_id and period_id = s.period_id and level_code = s.level_code and category = s.category and status = 'PUBLISHED';
  update quizbox_league.public_leaderboard_snapshots set status = 'PUBLISHED', published_at = now() where id = p_snapshot;
  return jsonb_build_object('snapshot_id', p_snapshot, 'status', 'PUBLISHED');
end $fn$;

create or replace function public.league_public_markets() returns jsonb language sql stable security definer set search_path = '' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.name), '[]'::jsonb) from public.markets m where coalesce(m.active, true);
$fn$;

create or replace function public.league_public_leaderboard(p_market uuid, p_level_code text, p_category text default 'MASTERY', p_limit integer default 40) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s record; idx text; n integer := greatest(1, least(coalesce(p_limit, 40), 40));
begin
  perform quizbox_league.require_public_leaderboard_on(); idx := quizbox_league.public_category_index(p_category);
  select * into s from quizbox_league.public_leaderboard_snapshots where market_id = p_market and level_code = btrim(p_level_code) and category = upper(btrim(p_category)) and index_code = idx and status = 'PUBLISHED' order by published_at desc limit 1;
  if s.id is null then return jsonb_build_object('published', false, 'market_id', p_market, 'level_code', btrim(p_level_code), 'category', upper(btrim(p_category)), 'rows', '[]'::jsonb); end if;
  return jsonb_build_object('published', true, 'market_id', s.market_id, 'period_id', s.period_id, 'category', s.category, 'level_code', s.level_code, 'methodology_version', s.methodology_version, 'eligible_count', s.eligible_count, 'published_at', s.published_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', r.rank, 'display_name', r.display_name, 'value', round(r.value::numeric, 2), 'shared', r.shared, 'rank_movement', r.rank_movement, 'badge_code', r.badge_code) order by r.rank, r.display_name) from quizbox_league.public_leaderboard_rows r where r.snapshot_id = s.id and r.rank <= n), '[]'::jsonb));
end $fn$;

create or replace function public.league_public_my_rank(p_market uuid, p_level_code text, p_category text default 'MASTERY') returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s record; r record; idx text;
begin
  if auth.uid() is null then return jsonb_build_object('visible', false); end if;
  perform quizbox_league.require_public_leaderboard_on(); idx := quizbox_league.public_category_index(p_category);
  select * into s from quizbox_league.public_leaderboard_snapshots where market_id = p_market and level_code = btrim(p_level_code) and category = upper(btrim(p_category)) and index_code = idx and status = 'PUBLISHED' order by published_at desc limit 1;
  if s.id is null then return jsonb_build_object('visible', false, 'published', false); end if;
  select rank, display_name, value, shared, badge_code into r from quizbox_league.public_leaderboard_rows where snapshot_id = s.id and learner_user_id = auth.uid();
  if r.rank is null then return jsonb_build_object('visible', false, 'published', true); end if;
  return jsonb_build_object('visible', true, 'published', true, 'rank', r.rank, 'display_name', r.display_name, 'value', round(r.value::numeric, 2), 'shared', r.shared, 'rank_movement', r.rank_movement, 'badge_code', r.badge_code, 'eligible_count', s.eligible_count);
end $fn$;

revoke all on function quizbox_league.require_public_leaderboard_on(), quizbox_league.require_public_leaderboard_admin(), quizbox_league.public_category_index(text) from public, anon, authenticated;
revoke all on function public.league_publication_prepare(uuid, uuid, text, text, text), public.league_publication_approve(uuid, text), public.league_publication_publish(uuid) from public, anon, authenticated;
revoke all on function public.league_public_markets(), public.league_public_leaderboard(uuid, text, text, integer), public.league_public_my_rank(uuid, text, text) from public, anon, authenticated;
grant execute on function public.league_publication_prepare(uuid, uuid, text, text, text), public.league_publication_approve(uuid, text), public.league_publication_publish(uuid) to authenticated;
grant execute on function public.league_public_markets(), public.league_public_leaderboard(uuid, text, text, integer), public.league_public_my_rank(uuid, text, text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
