-- Rollback of 20261205020000_league_subject_mastery.sql (Phase 03 slice J).
-- Drops the mastery functions and the flag. The migration only added these objects and nothing reads them yet (no result is stored), so nothing else changes.
begin;
drop function if exists public.league_mastery_report(uuid, uuid);
drop function if exists public.league_mastery_blueprint(uuid);
drop function if exists public.league_mastery_preview(uuid, uuid, uuid);
drop function if exists public.league_mastery_for(uuid, uuid, text, date);
drop function if exists quizbox_league.mastery_blueprint_json(jsonb);
drop function if exists quizbox_league.mastery_report_json(jsonb, uuid, uuid);
drop function if exists quizbox_league.mastery_json(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.mastery_subject_rows(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.mastery_sample(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.mastery_structure(jsonb);
drop function if exists quizbox_league.mastery_nodes(jsonb);
drop function if exists quizbox_league.require_mastery_admin();
drop function if exists quizbox_league.require_mastery_on();
delete from public.platform_settings where key = 'flags.league_scoring_mastery' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
