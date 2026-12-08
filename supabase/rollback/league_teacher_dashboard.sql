begin;
revoke all on function public.league_teacher_classes(uuid), public.league_teacher_dashboard_for(uuid, uuid) from public, anon, authenticated;
drop function if exists public.league_teacher_classes(uuid);
drop function if exists public.league_teacher_dashboard_for(uuid, uuid);
drop function if exists quizbox_league.require_teacher_dashboard_on();
delete from public.platform_settings where key = 'flags.league_teacher_dashboard_v1' and scope_type = 'global';
commit;
