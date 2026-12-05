-- Rollback of 20261204210000_league_descriptive_metrics.sql (Phase 03 slice G).
-- Drops the two functions and the flag. The migration only read data and added these objects, so nothing else changes: the ledger, the views and every flow are as before.
begin;
drop function if exists public.league_metrics_for(uuid, date, date);
drop function if exists quizbox_league.descriptive_metrics(uuid, date, date);
drop function if exists quizbox_league.require_descriptive_on();
delete from public.platform_settings where key = 'flags.league_scoring_descriptive' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
