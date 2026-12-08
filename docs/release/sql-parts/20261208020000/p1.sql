-- QuizBox Academic League, Phase 07: deterministic qualification and credential registry.
-- Administrator-only and default-off. Public award display and automatic revocation are deliberately not included.


insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_badge_issuance', 'false', 'Academic League: finalized badge qualification and credential registry (administrator review only)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_badge_issuance' and scope_type = 'global');

create schema if not exists quizbox_league;
revoke all on schema quizbox_league from public, anon, authenticated;

create table if not exists quizbox_league.badge_definitions (
  id uuid primary key default gen_random_uuid(),
  definition_key text not null unique check (definition_key ~ '^[A-Z0-9_]+$' and length(definition_key) <= 80),
  label text not null check (length(btrim(label)) between 2 and 120),
  scope text not null check (scope in ('CLASS', 'SCHOOL', 'REGION', 'NATIONAL_SUBJECT', 'NATIONAL_OVERALL')),
  material text not null check (material in ('BRONZE', 'SILVER', 'GOLD', 'DIAMOND')),
  minimum_cohort integer not null default 10 check (minimum_cohort >= 1 and minimum_cohort <= 1000000),
  maximum_rank integer not null default 40 check (maximum_rank between 1 and 1000),
  artwork_template_version text not null default 'qbadge-v1',
  status text not null default 'APPROVED' check (status in ('DRAFT', 'APPROVED', 'RETIRED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into quizbox_league.badge_definitions(definition_key, label, scope, material)
values
  ('CLASS_BRONZE', 'Bronze Q-Badge', 'CLASS', 'BRONZE'),
  ('SCHOOL_SILVER', 'Silver Q-Badge', 'SCHOOL', 'SILVER'),
  ('REGION_GOLD', 'Regional Gold Q-Badge', 'REGION', 'GOLD'),
  ('NATIONAL_SUBJECT_GOLD', 'National Subject Gold Q-Badge', 'NATIONAL_SUBJECT', 'GOLD'),
  ('NATIONAL_OVERALL_DIAMOND', 'National Overall Diamond Q-Badge', 'NATIONAL_OVERALL', 'DIAMOND')
on conflict (definition_key) do nothing;

create table if not exists quizbox_league.badge_awards (
  id uuid primary key default gen_random_uuid(),
  credential_id text not null unique check (credential_id ~ '^QB-[A-Z0-9]{20}$'),
  recipient_user_id uuid not null references public.profiles(id),
  definition_id uuid not null references quizbox_league.badge_definitions(id),
  material text not null check (material in ('BRONZE', 'SILVER', 'GOLD', 'DIAMOND')),
  rank_band text not null check (rank_band in ('QUALIFYING', 'ELITE', 'CHAMPIONSHIP')),
  exact_rank integer not null check (exact_rank between 1 and 40),
  rank_colours jsonb not null check (jsonb_typeof(rank_colours) = 'array'),
  championship_stars smallint not null default 0 check (championship_stars between 0 and 3),
  achievement_category text not null check (length(btrim(achievement_category)) between 2 and 80),
  market_id uuid not null references public.markets(id),
  region_id uuid references quizbox_league.regions(id),
  institution_id uuid references public.institutions(id),
  class_id uuid references public.classes(id),
  level_code text not null,
  subject_code text,
  eligible_cohort integer not null check (eligible_cohort >= 1),
  policy_version_id uuid references quizbox_league.scoring_policy_versions(id),
  ranking_snapshot_ref text not null check (length(btrim(ranking_snapshot_ref)) between 3 and 200),
  award_period_id uuid references quizbox_league.academic_periods(id),
  awarded_at timestamptz not null default now(),
  verification_status text not null default 'FINALIZED' check (verification_status in ('FINALIZED', 'REVOKED', 'SUPERSEDED')),
  artwork_template_version text not null,
  source_fingerprint text not null,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id),
  revocation_reason text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (recipient_user_id, definition_id, ranking_snapshot_ref),
  check ((verification_status = 'REVOKED') = (revoked_at is not null)),
  check (verification_status <> 'REVOKED' or length(btrim(coalesce(revocation_reason, ''))) >= 10)
);
create index if not exists badge_awards_recipient on quizbox_league.badge_awards(recipient_user_id, awarded_at desc);
create index if not exists badge_awards_snapshot on quizbox_league.badge_awards(ranking_snapshot_ref);

create table if not exists quizbox_league.badge_award_events (
  id uuid primary key default gen_random_uuid(),
  award_id uuid not null references quizbox_league.badge_awards(id),
  event_type text not null check (event_type in ('ISSUED', 'REVOKED', 'SUPERSEDED')),
  details jsonb not null default '{}'::jsonb,
  actor_user_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['badge_definitions', 'badge_awards', 'badge_award_events'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

create or replace function quizbox_league.badge_event_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' or tg_op = 'UPDATE' then raise exception 'LG_BADGE_EVENT_IMMUTABLE' using errcode = '55000'; end if;
  return new;
end $fn$;
drop trigger if exists badge_award_events_guard on quizbox_league.badge_award_events;
create trigger badge_award_events_guard before update or delete on quizbox_league.badge_award_events for each row execute function quizbox_league.badge_event_guard();

create or replace function quizbox_league.require_badges_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_badge_issuance'), false)
     or not coalesce(quizbox_core.flag('flags.league_badge_design_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_ranking_contract'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
  perform quizbox_league.require_results_admin();
end $fn$;
