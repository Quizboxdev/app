-- Rollback of 20261205070000_league_curriculum_sufficiency.sql (Phase 04 slice O).
-- Drops the three public functions, the helpers, the thresholds table and the flag. The thresholds go with the table: copy them first if you want to keep them. Nothing else was added.
begin;
drop function if exists public.league_curriculum_sufficiency(uuid, uuid, uuid, uuid, date);
drop function if exists public.league_curriculum_thresholds_get(uuid, date);
drop function if exists public.league_curriculum_thresholds_set(uuid, jsonb, date, text);
drop function if exists quizbox_league.curriculum_sufficiency_json(jsonb, uuid, uuid, uuid, uuid, jsonb);
drop function if exists quizbox_league.curriculum_evidence_json(bigint, bigint, numeric, numeric, bigint, jsonb);
drop function if exists quizbox_league.curriculum_evidence(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.curriculum_state(bigint, bigint, numeric, numeric, bigint, jsonb);
drop function if exists quizbox_league.curriculum_thresholds_for(uuid, date);
drop function if exists quizbox_league.curriculum_threshold_problems(jsonb);
drop function if exists quizbox_league.curriculum_threshold_defaults();
drop function if exists quizbox_league.require_sufficiency_admin();
drop table if exists quizbox_league.curriculum_thresholds;
drop function if exists quizbox_league.curriculum_thresholds_guard();
delete from public.platform_settings where key = 'flags.league_curriculum_sufficiency' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
