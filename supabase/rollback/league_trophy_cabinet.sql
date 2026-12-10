begin;
revoke all on function public.league_trophy_cabinet(uuid, integer) from public, anon, authenticated;
revoke all on function quizbox_league.require_trophy_cabinet_on() from public, anon, authenticated;
drop function if exists public.league_trophy_cabinet(uuid, integer);
drop function if exists quizbox_league.require_trophy_cabinet_on();
delete from public.platform_settings where key = 'flags.league_trophy_cabinet_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
