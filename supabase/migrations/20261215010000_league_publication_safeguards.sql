-- QuizBox Academic League, Phase 08: safeguards for published leaderboards (risk R-41).
--
--   * public.league_publication_retire  an administrator takes a board down, with a reason. Nothing is deleted.
--   * The public readers re-check every row when it is read: a learner who has since withdrawn consent, been erased or been
--     deactivated, or a minor without a granted consent, is no longer shown. Ranks of the others do not change.
--   * A public board holds a first name and an initial for EVERYONE, because an unrecorded age cannot be told from an adult's.
-- NOT solved here, and the public leaderboard switch should stay off until it is decided: the consent that is checked is still
-- the account consent, not a separate agreement to be listed publicly.
-- Behind the existing default-off switch flags.league_public_leaderboard_v1. No table is added.
begin;

do $chk$
begin
  if to_regprocedure('public.league_publication_publish(uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261208030000_league_publication_foundation.sql first'; end if;
end $chk$;

create or replace function quizbox_league.public_name(p_name text) returns text language sql immutable set search_path = '' as $fn$
  select case when x.n = '' then 'Learner'
              when x.n !~ '\s' then left(x.n, 150)
              else left(substring(x.n from '^\S+'), 140) || ' ' || upper(left(substring(x.n from '\S+$'), 1)) || '.' end
    from (select btrim(coalesce(p_name, '')) as n) x
$fn$;

create or replace function quizbox_league.publicly_listable(p_learner uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select exists (
    select 1 from public.student_profiles sp left join public.learner_consent lc on lc.user_id = sp.user_id
     where sp.user_id = p_learner and sp.status::text = 'active' and sp.erased_at is null
       and coalesce(lc.status::text, 'not_required') <> 'withdrawn'
       and (not coalesce(sp.is_minor, false) or coalesce(lc.status::text, 'not_required') = 'granted'))
$fn$;

create or replace function quizbox_league.public_row_name() returns trigger language plpgsql set search_path = '' as $fn$
begin
  new.display_name := quizbox_league.public_name(new.display_name);
  return new;
end $fn$;
drop trigger if exists public_leaderboard_rows_name on quizbox_league.public_leaderboard_rows;
create trigger public_leaderboard_rows_name before insert or update of display_name on quizbox_league.public_leaderboard_rows for each row execute function quizbox_league.public_row_name();
update quizbox_league.public_leaderboard_rows set display_name = quizbox_league.public_name(display_name) where display_name is distinct from quizbox_league.public_name(display_name);

create or replace function public.league_publication_retire(p_snapshot uuid, p_reason text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  if p_snapshot is null or length(btrim(coalesce(p_reason, ''))) < 10 or length(p_reason) > 500 then raise exception 'LG_PUBLIC_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot for update;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status = 'RETIRED' then return jsonb_build_object('snapshot_id', s.id, 'status', 'RETIRED', 'idempotent', true); end if;
  update quizbox_league.public_leaderboard_snapshots set status = 'RETIRED' where id = s.id;
  perform quizbox_core.audit('league.publication_retired', 'league_public_snapshot', s.id, jsonb_build_object('was', s.status, 'reason', btrim(p_reason)));
  return jsonb_build_object('snapshot_id', s.id, 'status', 'RETIRED', 'idempotent', false);
end $fn$;

create or replace function public.league_public_leaderboard(p_market uuid, p_level_code text, p_category text default 'MASTERY', p_limit integer default 40) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s record; idx text; n integer := greatest(1, least(coalesce(p_limit, 40), 40));
begin
  perform quizbox_league.require_public_leaderboard_on(); idx := quizbox_league.public_category_index(p_category);
  select * into s from quizbox_league.public_leaderboard_snapshots where market_id = p_market and level_code = btrim(p_level_code) and category = upper(btrim(p_category)) and index_code = idx and status = 'PUBLISHED' order by published_at desc limit 1;
  if s.id is null then return jsonb_build_object('published', false, 'market_id', p_market, 'level_code', btrim(p_level_code), 'category', upper(btrim(p_category)), 'rows', '[]'::jsonb); end if;
  return jsonb_build_object('published', true, 'market_id', s.market_id, 'period_id', s.period_id, 'category', s.category, 'level_code', s.level_code, 'methodology_version', s.methodology_version, 'eligible_count', s.eligible_count, 'published_at', s.published_at,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', x.rank, 'display_name', x.display_name, 'value', round(x.value::numeric, 2), 'shared', x.shared, 'rank_movement', x.rank_movement, 'badge_code', x.badge_code) order by x.rank, x.display_name)
      from (select * from quizbox_league.public_leaderboard_rows r where r.snapshot_id = s.id and quizbox_league.publicly_listable(r.learner_user_id) order by r.rank, r.display_name limit n) x), '[]'::jsonb));
end $fn$;

create or replace function public.league_public_my_rank(p_market uuid, p_level_code text, p_category text default 'MASTERY') returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s record; r record; idx text;
begin
  if auth.uid() is null then return jsonb_build_object('visible', false); end if;
  perform quizbox_league.require_public_leaderboard_on(); idx := quizbox_league.public_category_index(p_category);
  select * into s from quizbox_league.public_leaderboard_snapshots where market_id = p_market and level_code = btrim(p_level_code) and category = upper(btrim(p_category)) and index_code = idx and status = 'PUBLISHED' order by published_at desc limit 1;
  if s.id is null then return jsonb_build_object('visible', false, 'published', false); end if;
  select rank, display_name, value, shared, badge_code, rank_movement into r from quizbox_league.public_leaderboard_rows where snapshot_id = s.id and learner_user_id = auth.uid() and quizbox_league.publicly_listable(learner_user_id);
  if r.rank is null then return jsonb_build_object('visible', false, 'published', true); end if;
  return jsonb_build_object('visible', true, 'published', true, 'rank', r.rank, 'display_name', r.display_name, 'value', round(r.value::numeric, 2), 'shared', r.shared, 'rank_movement', r.rank_movement, 'badge_code', r.badge_code, 'eligible_count', s.eligible_count);
end $fn$;

revoke all on function quizbox_league.public_name(text), quizbox_league.publicly_listable(uuid), quizbox_league.public_row_name() from public, anon, authenticated;
revoke all on function public.league_publication_retire(uuid, text), public.league_public_leaderboard(uuid, text, text, integer), public.league_public_my_rank(uuid, text, text) from public, anon, authenticated;
grant execute on function public.league_publication_retire(uuid, text) to authenticated;
grant execute on function public.league_public_leaderboard(uuid, text, text, integer), public.league_public_my_rank(uuid, text, text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
