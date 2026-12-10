-- Rollback of 20261212010000_league_integrity.sql (Phase 11, migration M9).
-- Removes the four triggers it added to existing tables, then its functions, tables and flag. Holds, review requests, decisions and the integrity trail are DELETED with the tables: export them first
-- (select * from quizbox_league.integrity_holds, integrity_hold_releases, disputes, dispute_decisions, result_flag_events, integrity_audit).
-- Every hold stops being enforced. No existing function, table, column or grant was changed, so nothing else needs undoing. Run this BEFORE the rollbacks of the publication, badge registry and ledger migrations.
begin;
drop trigger if exists badge_awards_hold_check on quizbox_league.badge_awards;
drop trigger if exists public_leaderboard_snapshots_hold_check on quizbox_league.public_leaderboard_snapshots;
drop trigger if exists evidence_status_events_trail on quizbox_league.evidence_status_events;
drop trigger if exists badge_award_events_trail on quizbox_league.badge_award_events;
drop function if exists public.league_review_open(uuid, text, uuid, text);
drop function if exists public.league_review_status(uuid);
drop function if exists public.league_review_targets(uuid);
drop function if exists public.league_integrity_dispute_decide(uuid, text, text, text);
drop function if exists public.league_integrity_hold_release(uuid, text);
drop function if exists public.league_integrity_hold_place(text, uuid, text);
drop function if exists public.league_integrity_flag_result(uuid, text, text);
drop function if exists public.league_integrity_trail(uuid, integer);
drop function if exists public.league_integrity_dispute(uuid);
drop function if exists public.league_integrity_queue(integer);
drop function if exists quizbox_league.watch_badge_event();
drop function if exists quizbox_league.watch_ledger_status();
drop function if exists quizbox_league.hold_publication_check();
drop function if exists quizbox_league.hold_badge_check();
drop function if exists quizbox_league.disputable_results(uuid);
drop function if exists quizbox_league.dispute_subject(text, uuid, text, uuid);
drop function if exists quizbox_league.period_label(uuid);
drop function if exists quizbox_league.dispute_status(uuid);
drop function if exists quizbox_league.held(uuid, uuid, text);
drop function if exists quizbox_league.integrity_record(text, uuid, text, uuid, jsonb);
drop function if exists quizbox_league.consented_guardian(uuid, uuid);
drop function if exists quizbox_league.require_integrity_admin();
drop function if exists quizbox_league.require_integrity_on();
drop function if exists quizbox_league.integrity_enabled();
drop table if exists quizbox_league.integrity_audit;
drop table if exists quizbox_league.dispute_decisions;
drop table if exists quizbox_league.disputes;
drop table if exists quizbox_league.integrity_hold_releases;
drop table if exists quizbox_league.integrity_holds;
drop table if exists quizbox_league.result_flag_events;
drop function if exists quizbox_league.integrity_guard();
delete from public.platform_settings where key = 'flags.league_integrity_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
