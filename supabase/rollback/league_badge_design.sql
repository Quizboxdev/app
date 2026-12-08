begin;
delete from public.platform_settings where key = 'flags.league_badge_design_v1' and scope_type = 'global';
commit;
