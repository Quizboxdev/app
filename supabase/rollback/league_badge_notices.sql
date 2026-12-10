-- Undo 20261216010000_league_badge_notices. Notices already sent stay in the learners' lists.
begin;
drop trigger if exists badge_award_events_notice on quizbox_league.badge_award_events;
drop function if exists quizbox_league.badge_notice();
delete from public.platform_settings where key = 'flags.league_badge_notices_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
