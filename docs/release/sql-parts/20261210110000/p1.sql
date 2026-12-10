-- Academic League Phase 10, slice H: the learner's next milestones and locked or achievable badges (read only).
-- For one learner it says which approved badge definitions are earned, achievable or locked, and what to aim for next.
-- It reads the badge registry (the learner's own FINALIZED awards), the stored official results of finished terms (quizbox_league.index_results),
-- the enrolment ledger and, only while flags.league_curriculum_remediation is on, the learner's open remediation topics. It computes no rank and writes nothing.
-- It uses the eligibility rule of the ranking preview (11.2N: an OFFICIAL result with a VERIFIED enrolment overlapping the period) without ranking anyone:
-- the live ordering is administrator-only and unpublished, so the only ranks returned are the learner's own finalized badge ranks.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress (quizbox_league.sees_all, as the cabinet and passport).
-- Not returned: any cohort count of other learners, any live or preview rank, revoked or superseded awards, accuracy or thresholds of a topic, other learners.
-- Closed until the owner enables flags.league_milestones_v1 (which also needs the hierarchy, badge registry and stored-results flags).
-- Rollback: supabase/rollback/league_milestones.sql


insert into public.platform_settings(key, value, description)
select 'flags.league_milestones_v1', 'false'::jsonb,
       'Academic League: next milestones and locked or achievable badges for a learner (needs the hierarchy, badge registry and stored-results flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_milestones_v1' and scope_type = 'global');

create or replace function quizbox_league.require_milestones_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_milestones_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_badge_issuance'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;
