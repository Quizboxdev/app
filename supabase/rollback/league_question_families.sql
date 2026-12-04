-- Rollback of 20261204180000_league_question_families.sql (Phase 02 slice E).
-- Drops the report function and the private view. The migration only read data and added these two objects, so nothing else changes: the ledger, the question bank and every flow are as before.
begin;
drop function if exists public.league_ledger_family_report();
drop view if exists quizbox_league.evidence_with_family;
commit;
notify pgrst, 'reload schema';
