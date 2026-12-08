-- QuizBox Academic League, Phase 08: approved public leaderboard projections.
--
-- This is deliberately a snapshot boundary, not a live view over learner results.
-- Administrators prepare and approve a bounded projection, then explicitly publish it.
-- Public readers receive only the approved display name and ranking facts: no learner id,
-- school, class, email, raw evidence or private result document ever crosses the boundary.
-- Minor names require the existing learner_consent row to be granted; the existing
-- consent writer records the parent/teacher policy reference and audit actor.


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
