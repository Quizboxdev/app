-- Rollback of 20261205040000_league_scoring_results.sql (Phase 03 slice L).
-- Drops the result functions, the table and the flag. WARNING: the stored results go with the table. They are only worked-out figures (the evidence, the policy and the ledger are untouched, and compute can store them again), but a
-- revision history that matters must be exported first, because the table refuses deletes (it is dropped as a whole here). Nothing else read the table.
begin;
drop function if exists public.league_results_verify(uuid, uuid, uuid, uuid);
drop function if exists public.league_results_order(uuid, uuid, text, uuid);
drop function if exists public.league_results_read(uuid, uuid, uuid, text, uuid, boolean);
drop function if exists public.league_results_compute(uuid, uuid, uuid, uuid, text);
drop function if exists quizbox_league.results_scope(uuid, uuid, uuid);
drop function if exists quizbox_league.require_results_admin();
drop function if exists quizbox_league.require_results_on();
drop table if exists quizbox_league.index_results;
drop function if exists quizbox_league.results_truncate_guard();
drop function if exists quizbox_league.results_guard();
delete from public.platform_settings where key = 'flags.league_scoring_results' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
