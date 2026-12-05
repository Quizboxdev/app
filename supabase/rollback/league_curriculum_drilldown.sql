-- Rollback of 20261205060000_league_curriculum_drilldown.sql (Phase 04 slice N).
-- Drops the two public functions, the helpers, the (empty in this slice) links table and the flag. Nothing else was added. If anyone filled question_indicator_links by hand, those rows are lost: copy them first.
begin;
drop function if exists public.league_curriculum_drilldown(uuid, uuid, uuid, uuid, integer);
drop function if exists public.league_curriculum_shape(uuid, uuid);
drop function if exists quizbox_league.curriculum_shape_json(jsonb, uuid, uuid);
drop function if exists quizbox_league.curriculum_drill_json(jsonb, uuid, uuid, uuid, uuid, integer);
drop function if exists quizbox_league.curriculum_stats_json(bigint, bigint, numeric, numeric, bigint, numeric, numeric, integer);
drop function if exists quizbox_league.curriculum_rows(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.curriculum_tree(jsonb);
drop function if exists quizbox_league.require_drilldown_admin();
drop table if exists quizbox_league.question_indicator_links;
delete from public.platform_settings where key = 'flags.league_curriculum_drilldown' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
