-- Rollback of 20261204160000_league_ledger_live_challenge.sql (Phase 02 slice C).
-- Removes the trigger on public.challenge_attempts, the functions, the failure log and the flag. Challenge submission behaves exactly as it did before the migration (the trigger never changed what it does).
-- Evidence already written to the ledger stays there (it is append-only by design). The failure log is deleted with this rollback: read it first if you want to keep it
-- (select * from quizbox_league.ledger_live_failures).
begin;
drop trigger if exists challenge_attempt_ledger on public.challenge_attempts;
drop function if exists public.league_ledger_live_status();
drop function if exists quizbox_league.ledger_challenge_live();
drop function if exists quizbox_league.ledger_challenge_rows(uuid);
drop table if exists quizbox_league.ledger_live_failures;
delete from public.platform_settings where scope_type = 'global' and key = 'flags.league_ledger_live';
commit;
notify pgrst, 'reload schema';
