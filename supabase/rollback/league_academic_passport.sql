begin;
revoke all on function public.league_academic_passport(uuid) from public, anon, authenticated;
revoke all on function quizbox_league.require_academic_passport_on() from public, anon, authenticated;
drop function if exists public.league_academic_passport(uuid);
drop function if exists quizbox_league.require_academic_passport_on();
delete from public.platform_settings where key = 'flags.league_academic_passport_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
