-- Rollback of 20261206010000_league_ranking_contract.sql.
begin;
drop function if exists public.league_results_ranking_contract(uuid, uuid, text, uuid);
delete from public.platform_settings where key = 'flags.league_ranking_contract' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
