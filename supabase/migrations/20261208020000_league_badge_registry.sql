-- QuizBox Academic League, Phase 07: deterministic qualification and credential registry.
-- Administrator-only and default-off. Public award display and automatic revocation are deliberately not included.
begin;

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

create or replace function public.league_badge_qualify_preview(
  p_scope text,
  p_rank integer,
  p_eligible_cohort integer,
  p_ranking_status text,
  p_definition_key text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare scope text := upper(btrim(coalesce(p_scope, ''))); d quizbox_league.badge_definitions; colours jsonb; state text; stars integer := 0; eligible boolean := false; reason text := 'ELIGIBLE';
begin
  perform quizbox_league.require_badges_admin();
  if scope not in ('CLASS', 'SCHOOL', 'REGION', 'NATIONAL_SUBJECT', 'NATIONAL_OVERALL') then raise exception 'LG_BADGE_SCOPE_UNKNOWN' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where definition_key = coalesce(nullif(upper(btrim(p_definition_key)), ''), scope || case when scope = 'CLASS' then '_BRONZE' when scope = 'SCHOOL' then '_SILVER' when scope = 'REGION' then '_GOLD' when scope = 'NATIONAL_SUBJECT' then '_GOLD' else '_DIAMOND' end) and status = 'APPROVED';
  if d.id is null then raise exception 'LG_BADGE_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_rank is null or p_rank < 1 then state := 'UNRANKED'; colours := '[]'::jsonb; reason := 'RANK_MISSING';
  elsif p_rank > d.maximum_rank then state := 'CONTENDER'; colours := '[]'::jsonb; reason := 'RANK_OUTSIDE_AWARD_BAND';
  elsif p_rank >= 31 then state := 'QUALIFYING'; colours := '["RED"]'::jsonb;
  elsif p_rank >= 21 then state := 'QUALIFYING'; colours := '["RED", "YELLOW"]'::jsonb;
  elsif p_rank > 10 then state := 'QUALIFYING'; colours := '["RED", "YELLOW", "GREEN"]'::jsonb;
  else state := case when p_rank > 3 then 'ELITE' else 'CHAMPIONSHIP' end; colours := '["RED", "YELLOW", "GREEN", "BLUE"]'::jsonb; stars := case when p_rank = 1 then 3 when p_rank = 2 then 2 when p_rank = 3 then 1 else 0 end;
  end if;
  if reason = 'ELIGIBLE' and coalesce(p_eligible_cohort, 0) < d.minimum_cohort then reason := 'COHORT_TOO_SMALL'; end if;
  if reason = 'ELIGIBLE' and upper(coalesce(p_ranking_status, '')) <> 'FINALIZED' then reason := 'RANKING_NOT_FINALIZED'; end if;
  eligible := reason = 'ELIGIBLE';
  return jsonb_build_object('eligible', eligible, 'reason', reason, 'definition_key', d.definition_key, 'scope', d.scope, 'material', d.material, 'state', state, 'rank', p_rank, 'rank_colours', colours, 'championship_stars', stars, 'eligible_cohort', p_eligible_cohort, 'minimum_cohort', d.minimum_cohort, 'ranking_status', upper(coalesce(p_ranking_status, '')));
end $fn$;

create or replace function public.league_badge_issue(
  p_recipient uuid,
  p_definition_key text,
  p_rank integer,
  p_eligible_cohort integer,
  p_ranking_status text,
  p_ranking_snapshot_ref text,
  p_market uuid,
  p_level_code text,
  p_achievement_category text,
  p_award_period uuid default null,
  p_policy_version uuid default null,
  p_region uuid default null,
  p_institution uuid default null,
  p_class uuid default null,
  p_subject_code text default null,
  p_artwork_template_version text default 'qbadge-v1'
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d quizbox_league.badge_definitions; q jsonb; a quizbox_league.badge_awards; credential text; source_key text; was_existing boolean := false;
begin
  perform quizbox_league.require_badges_admin();
  if p_recipient is null or p_market is null or nullif(btrim(p_level_code), '') is null then raise exception 'LG_BADGE_RECIPIENT_CONTEXT_REQUIRED' using errcode = '22023'; end if;
  if nullif(btrim(p_ranking_snapshot_ref), '') is null then raise exception 'LG_BADGE_SNAPSHOT_REQUIRED' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where definition_key = upper(btrim(p_definition_key)) and status = 'APPROVED';
  if d.id is null then raise exception 'LG_BADGE_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  q := public.league_badge_qualify_preview(d.scope, p_rank, p_eligible_cohort, p_ranking_status, d.definition_key);
  if not coalesce((q ->> 'eligible')::boolean, false) then raise exception 'LG_BADGE_INELIGIBLE' using errcode = '55000', detail = q::text; end if;
  source_key := p_recipient::text || '|' || d.definition_key || '|' || btrim(p_ranking_snapshot_ref);
  credential := 'QB-' || upper(substr(md5(source_key), 1, 20));
  select * into a from quizbox_league.badge_awards where recipient_user_id = p_recipient and definition_id = d.id and ranking_snapshot_ref = btrim(p_ranking_snapshot_ref);
  if a.id is not null then was_existing := true;
  else
    insert into quizbox_league.badge_awards(credential_id, recipient_user_id, definition_id, material, rank_band, exact_rank, rank_colours, championship_stars, achievement_category, market_id, region_id, institution_id, class_id, level_code, subject_code, eligible_cohort, policy_version_id, ranking_snapshot_ref, award_period_id, artwork_template_version, source_fingerprint, created_by)
    values (credential, p_recipient, d.id, d.material, q ->> 'state', p_rank, q -> 'rank_colours', (q ->> 'championship_stars')::smallint, btrim(p_achievement_category), p_market, p_region, p_institution, p_class, btrim(p_level_code), nullif(btrim(p_subject_code), ''), p_eligible_cohort, p_policy_version, btrim(p_ranking_snapshot_ref), p_award_period, coalesce(nullif(btrim(p_artwork_template_version), ''), d.artwork_template_version), md5(source_key), auth.uid())
    on conflict (recipient_user_id, definition_id, ranking_snapshot_ref) do nothing
    returning * into a;
    if a.id is null then select * into a from quizbox_league.badge_awards where recipient_user_id = p_recipient and definition_id = d.id and ranking_snapshot_ref = btrim(p_ranking_snapshot_ref); was_existing := true; end if;
    if not was_existing then
      insert into quizbox_league.badge_award_events(award_id, event_type, details, actor_user_id) values (a.id, 'ISSUED', jsonb_build_object('credential_id', a.credential_id, 'definition_key', d.definition_key, 'ranking_snapshot_ref', a.ranking_snapshot_ref), auth.uid());
      perform quizbox_core.audit('league.badge_issued', 'league_badge_award', a.id, jsonb_build_object('credential_id', a.credential_id, 'definition_key', d.definition_key, 'ranking_snapshot_ref', a.ranking_snapshot_ref));
    end if;
  end if;
  return jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'definition_key', d.definition_key, 'recipient_user_id', a.recipient_user_id, 'verification_status', a.verification_status, 'idempotent', was_existing, 'rank', a.exact_rank, 'material', a.material, 'rank_colours', a.rank_colours, 'championship_stars', a.championship_stars, 'eligible_cohort', a.eligible_cohort, 'ranking_snapshot_ref', a.ranking_snapshot_ref, 'award_period_id', a.award_period_id);
end $fn$;

create or replace function public.league_badge_awards_read(p_recipient uuid default null, p_status text default null, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_badges_admin();
  if p_limit is not null and (p_limit < 1 or p_limit > 500) then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'recipient_user_id', a.recipient_user_id, 'definition_id', a.definition_id, 'material', a.material, 'rank', a.exact_rank, 'rank_band', a.rank_band, 'verification_status', a.verification_status, 'eligible_cohort', a.eligible_cohort, 'ranking_snapshot_ref', a.ranking_snapshot_ref, 'award_period_id', a.award_period_id, 'awarded_at', a.awarded_at) order by a.awarded_at desc) from quizbox_league.badge_awards a where (p_recipient is null or a.recipient_user_id = p_recipient) and (p_status is null or a.verification_status = upper(p_status)) limit coalesce(p_limit, 100)), '[]'::jsonb);
end $fn$;

create or replace function public.league_badge_revoke(p_award uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards;
begin
  perform quizbox_league.require_badges_admin();
  if p_award is null or length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'LG_BADGE_REVOCATION_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into a from quizbox_league.badge_awards where id = p_award for update;
  if a.id is null then raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002'; end if;
  if a.verification_status = 'REVOKED' then return jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'verification_status', a.verification_status, 'idempotent', true); end if;
  update quizbox_league.badge_awards set verification_status = 'REVOKED', revoked_at = now(), revoked_by = auth.uid(), revocation_reason = btrim(p_reason) where id = a.id returning * into a;
  insert into quizbox_league.badge_award_events(award_id, event_type, details, actor_user_id) values (a.id, 'REVOKED', jsonb_build_object('reason', a.revocation_reason), auth.uid());
  perform quizbox_core.audit('league.badge_revoked', 'league_badge_award', a.id, jsonb_build_object('credential_id', a.credential_id, 'reason', a.revocation_reason));
  return jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'verification_status', a.verification_status, 'idempotent', false);
end $fn$;

revoke all on function quizbox_league.badge_event_guard(), quizbox_league.require_badges_admin() from public, anon, authenticated;
revoke all on function public.league_badge_qualify_preview(text, integer, integer, text, text), public.league_badge_issue(uuid, text, integer, integer, text, text, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, text), public.league_badge_awards_read(uuid, text, integer), public.league_badge_revoke(uuid, text) from public, anon, authenticated;
grant execute on function public.league_badge_qualify_preview(text, integer, integer, text, text), public.league_badge_issue(uuid, text, integer, integer, text, text, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, text), public.league_badge_awards_read(uuid, text, integer), public.league_badge_revoke(uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
