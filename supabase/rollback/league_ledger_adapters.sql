-- Rollback of 20261204150000_league_ledger_adapters.sql (Phase 02 slice B).
-- Drops the three administrator functions and the read-only source function. It does NOT touch the ledger: evidence already written by league_ledger_backfill_apply stays in quizbox_league.evidence_ledger
-- (it is append-only by design). To remove that evidence as well, run supabase/rollback/league_evidence_ledger.sql afterwards, and export it first.
-- The migration changed no existing table, function, policy or trigger, so nothing else needs undoing.
begin;
drop function if exists public.league_ledger_reconcile();
drop function if exists public.league_ledger_backfill_apply(boolean, integer);
drop function if exists public.league_ledger_backfill_preview();
drop function if exists quizbox_league.ledger_source_rows();
commit;
notify pgrst, 'reload schema';
