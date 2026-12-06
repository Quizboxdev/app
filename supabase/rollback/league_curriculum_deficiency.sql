-- Rollback of 20261205080000_league_curriculum_deficiency.sql (Phase 04 slice P).
-- Drops the two public functions, the helpers and the flag. Nothing else was added, so no data is lost.
begin;
drop function if exists public.league_curriculum_deficiency_counts(uuid, uuid, text, date, integer);
drop function if exists public.league_curriculum_deficiencies(uuid, uuid, uuid, text, date, integer);
drop function if exists quizbox_league.curriculum_recommendation(uuid, text, bigint, bigint);
drop function if exists quizbox_league.curriculum_bank(jsonb, text, uuid);
drop function if exists quizbox_league.curriculum_findings(jsonb, uuid, uuid, uuid, jsonb, text);
drop function if exists quizbox_league.curriculum_node_types();
drop function if exists quizbox_league.require_deficiency_admin();
delete from public.platform_settings where key = 'flags.league_curriculum_deficiency' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
