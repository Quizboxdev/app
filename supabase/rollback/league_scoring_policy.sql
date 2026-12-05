-- Rollback of 20261204230000_league_scoring_policy.sql (Phase 03 slice H).
-- Drops the policy functions, the three tables (with their triggers) and the flag. The migration only added these objects and nothing reads them yet, so nothing else changes.
-- WARNING: this deletes every policy, version and history row. Use it only before any policy has been approved, or after exporting them (select * from quizbox_league.scoring_policy_versions).
begin;
drop function if exists public.league_policy_events(uuid);
drop function if exists public.league_policy_list(uuid);
drop function if exists public.league_policy_active(uuid, text, date);
drop function if exists public.league_policy_retire(uuid, date, text);
drop function if exists public.league_policy_reject(uuid, text);
drop function if exists public.league_policy_approve(uuid, text);
drop function if exists public.league_policy_dry_run(uuid);
drop function if exists public.league_policy_revise(uuid, jsonb, date, text);
drop function if exists public.league_policy_draft(uuid, jsonb, date, text);
drop function if exists public.league_policy_create(uuid, text, text);
drop function if exists quizbox_league.policy_active_version(uuid, text, date);
drop function if exists quizbox_league.policy_version_json(quizbox_league.scoring_policy_versions, boolean);
drop function if exists quizbox_league.policy_event(uuid, uuid, text, text, jsonb);
drop table if exists quizbox_league.scoring_policy_events;
drop table if exists quizbox_league.scoring_policy_versions;
drop table if exists quizbox_league.scoring_policies;
drop function if exists quizbox_league.policy_content_check(jsonb);
drop function if exists quizbox_league.policy_shape_problems(jsonb);
drop function if exists quizbox_league.policy_num(jsonb, text);
drop function if exists quizbox_league.policy_fingerprint(jsonb, date);
drop function if exists quizbox_league.policy_defaults();
drop function if exists quizbox_league.policy_extension_problems(jsonb);
drop function if exists quizbox_league.policy_extension_defaults();
drop function if exists quizbox_league.policy_extension_keys();
drop function if exists quizbox_league.policy_event_guard();
drop function if exists quizbox_league.policy_guard();
drop function if exists quizbox_league.policy_version_guard();
drop function if exists quizbox_league.require_policy_admin();
drop function if exists quizbox_league.require_policy_on();
delete from public.platform_settings where key = 'flags.league_scoring_policy' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
