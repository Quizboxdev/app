-- Rollback of 20261205010000_league_scoring_eligibility.sql (Phase 03 slice I).
-- Drops the eligibility functions and the flag and puts the three parameter hooks of slice H back to adding nothing. The migration only added these objects and nothing reads them yet, so nothing else changes.
-- WARNING: after this, a policy version that carries the four slice I parameters (counted_evidence, unknown_independence_before, accepted_enrolment_verification, repeat_rule) is no longer valid by the checks of slice H
-- (UNKNOWN_KEY). Approved versions never change, so they stay as they are, but a draft that holds them can no longer be dry-run or approved until the keys are removed. Use this only before such a version has been drafted.
begin;
drop function if exists public.league_eligibility_report(uuid, uuid);
drop function if exists public.league_eligibility_preview(uuid, uuid, uuid, integer);
drop function if exists public.league_eligibility_for(uuid, uuid, text, date, integer);
drop function if exists quizbox_league.eligibility_json(jsonb, uuid, uuid, uuid, integer);
drop function if exists quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid);
drop function if exists quizbox_league.require_eligibility_admin();
drop function if exists quizbox_league.require_eligibility_on();
create or replace function quizbox_league.policy_extension_keys() returns text[] language sql immutable set search_path = '' as $fn$ select array[]::text[] $fn$;
create or replace function quizbox_league.policy_extension_defaults() returns jsonb language sql immutable set search_path = '' as $fn$ select '{}'::jsonb $fn$;
create or replace function quizbox_league.policy_extension_problems(p jsonb) returns jsonb language sql stable set search_path = '' as $fn$ select '[]'::jsonb $fn$;
delete from public.platform_settings where key = 'flags.league_scoring_eligibility' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
