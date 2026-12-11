-- Undo 20261219050000_league_notices. Notices already delivered stay in the learner's inbox.
begin;
drop trigger if exists index_results_notice on quizbox_league.index_results;
drop trigger if exists badge_award_events_colour_notice on quizbox_league.badge_award_events;
drop trigger if exists curriculum_remediation_notice on quizbox_league.curriculum_remediation_events;
drop trigger if exists special_awards_notice on quizbox_league.special_awards;
drop function if exists public.league_notice_preference_set(boolean);
drop function if exists public.league_notice_preference();
drop function if exists quizbox_league.result_notice();
drop function if exists quizbox_league.colour_notice();
drop function if exists quizbox_league.improvement_notice();
drop function if exists quizbox_league.special_notice();
drop function if exists quizbox_league.send_notice(uuid, text, text, text, text, text);
drop table if exists quizbox_league.notice_log;
drop table if exists quizbox_league.notice_preferences;
delete from public.platform_settings where key = 'flags.league_notices_v2' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
