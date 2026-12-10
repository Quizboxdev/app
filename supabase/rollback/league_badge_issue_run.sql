-- Undo 20261214010000_league_badge_issue_run: removes the issuing functions and their switch. Awards already issued stay in the registry.
begin;
drop function if exists public.league_badge_run_issue(uuid, uuid, text, text, text, uuid, text);
drop function if exists public.league_badge_run_preview(uuid, uuid, text, text, text, uuid);
drop function if exists public.league_badge_run_groups(uuid, uuid, text, text, text);
drop function if exists public.league_badge_run_options();
drop function if exists quizbox_league.badge_run(uuid, uuid, text, text, text, uuid);
drop function if exists quizbox_league.badge_run_period(uuid, uuid, text, text, text);
drop function if exists quizbox_league.badge_run_pool(uuid, uuid, text, text);
drop function if exists quizbox_league.require_badge_issuing_admin();
delete from public.platform_settings where key = 'flags.league_badge_issuing_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
