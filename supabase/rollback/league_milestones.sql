begin;
revoke all on function public.league_milestones(uuid) from public, anon, authenticated;
revoke all on function quizbox_league.require_milestones_on() from public, anon, authenticated;
drop function if exists public.league_milestones(uuid);
drop function if exists quizbox_league.require_milestones_on();
delete from public.platform_settings where key = 'flags.league_milestones_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
