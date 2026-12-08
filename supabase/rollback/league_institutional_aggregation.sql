begin;
drop function if exists public.league_results_institutional_preview(uuid, uuid, text, text, text, uuid, integer);
delete from public.platform_settings where key = 'flags.league_institutional_aggregation' and scope_type = 'global';
commit;
