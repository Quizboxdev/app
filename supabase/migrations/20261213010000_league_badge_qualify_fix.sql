-- QuizBox Academic League: badge qualification fix. In 20261208020000 league_badge_qualify_preview named a variable like the column `scope`, so every call
-- (and so every league_badge_issue) failed with 'column reference "scope" is ambiguous' and no badge could be issued. Only the variable is renamed.
-- No table, rule, flag or permission changes. Needs 20261208020000. Safe to run again.
begin;

create or replace function public.league_badge_qualify_preview(
  p_scope text,
  p_rank integer,
  p_eligible_cohort integer,
  p_ranking_status text,
  p_definition_key text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_scope text := upper(btrim(coalesce(p_scope, ''))); d quizbox_league.badge_definitions; colours jsonb; state text; stars integer := 0; eligible boolean := false; reason text := 'ELIGIBLE';
begin
  perform quizbox_league.require_badges_admin();
  if v_scope not in ('CLASS', 'SCHOOL', 'REGION', 'NATIONAL_SUBJECT', 'NATIONAL_OVERALL') then raise exception 'LG_BADGE_SCOPE_UNKNOWN' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where definition_key = coalesce(nullif(upper(btrim(p_definition_key)), ''), v_scope || case when v_scope = 'CLASS' then '_BRONZE' when v_scope = 'SCHOOL' then '_SILVER' when v_scope = 'REGION' then '_GOLD' when v_scope = 'NATIONAL_SUBJECT' then '_GOLD' else '_DIAMOND' end) and status = 'APPROVED';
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

revoke all on function public.league_badge_qualify_preview(text, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.league_badge_qualify_preview(text, integer, integer, text, text) to authenticated;

commit;
notify pgrst, 'reload schema';
