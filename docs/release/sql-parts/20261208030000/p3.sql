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


notify pgrst, 'reload schema';
