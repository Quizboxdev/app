-- Undo Phase 04 slice Q. The export and recovery plan for remediation event history is an owner decision.
begin;
drop function if exists public.league_curriculum_remediation_counts(uuid, uuid);
drop function if exists public.league_curriculum_remediation_refresh(uuid, uuid, uuid, uuid, date);
drop function if exists quizbox_league.curriculum_remediation_scope(uuid, uuid);
drop function if exists quizbox_league.require_remediation_admin();
drop table if exists quizbox_league.curriculum_remediation_events;
drop function if exists quizbox_league.guard_curriculum_remediation_events();
delete from public.platform_settings where key = 'flags.league_curriculum_remediation' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
