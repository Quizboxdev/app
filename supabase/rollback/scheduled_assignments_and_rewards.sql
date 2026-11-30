-- Rollback for 20261129100000_scheduled_assignments_and_rewards.sql
-- Safe only before production reward/schedule data is retained, or during preview rollback.

begin;

drop function if exists public.qb_teacher_scheduled_analytics(uuid);
drop function if exists public.qb_parent_learning_intelligence(uuid, date, date, text);
drop function if exists public.qb_upsert_learning_goal(uuid, text, integer, integer[], text);
drop function if exists public.qb_record_learning_heartbeat(uuid, uuid, uuid, text, text, integer, boolean);
drop function if exists public.qb_reward_decide(uuid, text, text);
drop function if exists public.qb_finalize_scheduled_attempt(uuid);
drop function if exists public.qb_start_scheduled_attempt(uuid, text);
drop function if exists public.qb_learner_learning_plan(text);
drop function if exists public.qb_manage_scheduled_assignment(text, uuid, text);
drop function if exists public.qb_publish_scheduled_batch(jsonb);
drop function if exists public.qb_eligible_subjects_for_learner(uuid);
drop function if exists public.qb_guardian_request_link(text, boolean, boolean);
drop function if exists public.qb_guardian_children();

alter table public.attempts
  drop column if exists allocation_id,
  drop column if exists scheduled_assignment_id;

drop table if exists public.reward_ledger_events;
drop table if exists public.reward_ledger;
drop table if exists public.reward_rules;
drop table if exists public.learning_activity_intervals;
drop table if exists public.learning_sessions;
drop table if exists public.learning_goals;
drop table if exists public.scheduled_assignment_allocations;
drop table if exists public.scheduled_assignments;
drop table if exists public.scheduled_assignment_series;
drop table if exists public.assignment_templates;

delete from public.platform_settings
where key in ('flags.scheduled_assignments', 'flags.teacher_cash_rewards');

commit;
