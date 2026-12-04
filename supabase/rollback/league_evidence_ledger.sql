-- Rollback of 20261204140000_league_evidence_ledger.sql (Phase 02 slice A).
-- Drops the ledger, its status history, its functions and its flag. Any evidence written to the ledger is DELETED with it: export it first if a real adapter has written anything
-- (select * from quizbox_league.evidence_ledger; select * from quizbox_league.evidence_status_events). The migration changed no existing table, function or policy, so nothing else needs undoing.
-- Run this BEFORE the rollbacks of Phase 01 slices D, C, B and A: the slice A rollback drops the whole quizbox_league schema, which would delete the ledger without warning.
begin;
drop function if exists public.league_ledger_set_status(uuid, text, text, text);
drop function if exists public.league_ledger_summary(uuid);
drop function if exists public.league_evidence_for(uuid, integer);
drop function if exists quizbox_league.ledger_append(uuid, text, text, timestamptz, text, numeric, numeric, uuid, uuid, uuid, integer, text, text);
drop function if exists quizbox_league.ledger_status(uuid);
drop function if exists quizbox_league.require_ledger_on();
drop function if exists quizbox_league.ledger_enabled();
drop table if exists quizbox_league.evidence_status_events;
drop table if exists quizbox_league.evidence_ledger;
drop function if exists quizbox_league.ledger_truncate_guard();
drop function if exists quizbox_league.status_event_guard();
drop function if exists quizbox_league.ledger_guard();
delete from public.platform_settings where scope_type = 'global' and key = 'flags.league_evidence_ledger';
commit;
notify pgrst, 'reload schema';
