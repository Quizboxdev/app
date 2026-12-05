-- Rollback of 20261205050000_league_scoring_review.sql (Phase 03 slice M).
-- Drops the dry-run function, its guard and the flag. Nothing else was added and nothing was stored, so no data is lost.
begin;
drop function if exists public.league_scoring_dry_run(uuid, uuid, uuid, integer);
drop function if exists quizbox_league.require_review_admin();
delete from public.platform_settings where key = 'flags.league_scoring_review' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
