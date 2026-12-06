begin;
drop function if exists public.league_results_eligible_preview(uuid,uuid,text,text,integer);
delete from public.platform_settings where key='flags.league_eligible_ranking_preview' and scope_type='global';
commit;
notify pgrst, 'reload schema';
