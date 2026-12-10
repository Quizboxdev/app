-- QuizBox Academic League, Phase 08: two administrator reads for the publication screen.
--
-- The publication foundation can prepare, approve and publish a snapshot but offers no way to find a snapshot again or to see
-- what it would publish. These two functions only read. Both are behind the same switches and the same administrator check as
-- the lifecycle, so nothing is added to what the public or a signed-in non-administrator can see. No learner id is returned.
begin;

create or replace function public.league_publication_list(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_public_leaderboard_admin();
  if p_market is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'snapshot_id', s.id, 'status', s.status, 'category', s.category, 'level_code', s.level_code,
        'academic_year', p.academic_year, 'term', p.term, 'policy_version_no', v.version_no,
        'eligible_count', s.eligible_count, 'row_count', (select count(*) from quizbox_league.public_leaderboard_rows r where r.snapshot_id = s.id),
        'notes', s.notes, 'created_at', s.created_at, 'approved_at', s.approved_at, 'published_at', s.published_at,
        'created_by_me', s.created_by = auth.uid(), 'approved_by_creator', s.approved_by = s.created_by)
      order by s.created_at desc, s.id)
      from (select * from quizbox_league.public_leaderboard_snapshots x where x.market_id = p_market order by x.created_at desc, x.id limit 100) s
      join quizbox_league.academic_periods p on p.id = s.period_id
      join quizbox_league.scoring_policy_versions v on v.id = s.policy_version_id), '[]'::jsonb);
end $fn$;

-- Exactly the fields the public reader would show for this snapshot, so an approver sees the names before they are public.
create or replace function public.league_publication_rows(p_snapshot uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  return jsonb_build_object('snapshot_id', s.id, 'status', s.status,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rank', r.rank, 'display_name', r.display_name, 'value', round(r.value::numeric, 2), 'shared', r.shared, 'rank_movement', r.rank_movement) order by r.rank, r.display_name)
      from quizbox_league.public_leaderboard_rows r where r.snapshot_id = s.id), '[]'::jsonb));
end $fn$;

revoke all on function public.league_publication_list(uuid), public.league_publication_rows(uuid) from public, anon, authenticated;
grant execute on function public.league_publication_list(uuid), public.league_publication_rows(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
