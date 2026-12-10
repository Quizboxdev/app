-- Undo 20261217010000_league_badge_verification. The record of sharing choices goes with the table.
begin;
drop function if exists public.league_badge_verify(text);
drop function if exists public.league_badge_share(uuid, boolean);
drop function if exists public.league_badge_sharing(uuid);
drop function if exists quizbox_league.may_share_badges(uuid, uuid);
drop function if exists quizbox_league.badge_shared(uuid);
drop function if exists quizbox_league.require_badge_verification_on();
drop table if exists quizbox_league.badge_share_events;
delete from public.platform_settings where key = 'flags.league_badge_verification_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
