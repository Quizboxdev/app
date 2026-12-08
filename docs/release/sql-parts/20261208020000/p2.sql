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
