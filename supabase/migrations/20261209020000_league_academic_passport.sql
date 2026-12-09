-- Academic League Phase 10, slice C: the learner's academic passport, first part (read only).
-- Returns the learner's level and school history (from the append-only enrolment ledger) and the highest finalized badge in each scope.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress. Nothing is written, shared or made public.
-- Not in this slice: subject mastery history, practice and competition activity, growth, curriculum coverage, interventions, historical rankings, sharing and verification.
-- Closed until the owner enables flags.league_academic_passport_v1 (which also needs the hierarchy and badge registry flags).
-- Rollback: supabase/rollback/league_academic_passport.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_academic_passport_v1', 'false'::jsonb,
       'Academic League: the learner''s academic passport, level and school history plus highest badges (needs the hierarchy and badge registry flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_academic_passport_v1' and scope_type = 'global');

create or replace function quizbox_league.require_academic_passport_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_academic_passport_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_badge_issuance'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- Levels: every enrolment row, newest first. A row is the learner's place for the half-open range [valid_from, valid_to); valid_to is null while current.
-- Only fields about the learner's own history are returned: no staff ids, no source, no class or market internals.
-- Highest achievement by scope: among FINALIZED awards only (never revoked or superseded), the best exact rank in each scope; ties go to the most recent award.
create or replace function public.league_academic_passport(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare result jsonb;
begin
  perform quizbox_league.require_academic_passport_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'levels', '[]'::jsonb, 'highest_by_scope', '[]'::jsonb, 'counts', null);
  end if;
  with e as (
    select en.id, en.level_code, en.section, en.valid_from, en.valid_to, en.verification, en.end_reason, i.name as school_name
    from quizbox_league.learner_enrolments en
    left join public.institutions i on i.id = en.institution_id
    where en.learner_user_id = p_learner
  ), best as (
    select distinct on (d.scope) d.scope, d.label, a.material, a.exact_rank, a.eligible_cohort, a.level_code, a.subject_code, a.awarded_at,
           p.academic_year, p.term
    from quizbox_league.badge_awards a
    join quizbox_league.badge_definitions d on d.id = a.definition_id
    left join quizbox_league.academic_periods p on p.id = a.award_period_id
    where a.recipient_user_id = p_learner and a.verification_status = 'FINALIZED'
    order by d.scope, a.exact_rank, a.awarded_at desc, a.id
  )
  select jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'counts', jsonb_build_object(
      'enrolments', (select count(*) from e),
      'schools', (select count(distinct school_name) from e where school_name is not null),
      'finalized_badges', (select count(*) from quizbox_league.badge_awards where recipient_user_id = p_learner and verification_status = 'FINALIZED')),
    'levels', coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'level_code', e.level_code, 'section', e.section, 'school', e.school_name, 'valid_from', e.valid_from, 'valid_to', e.valid_to,
      'current', e.valid_to is null, 'verification', e.verification, 'end_reason', e.end_reason
    ) order by e.valid_from desc, e.id) from e), '[]'::jsonb),
    'highest_by_scope', coalesce((select jsonb_agg(jsonb_build_object(
      'scope', b.scope, 'label', b.label, 'material', b.material, 'rank', b.exact_rank, 'eligible_cohort', b.eligible_cohort,
      'level_code', b.level_code, 'subject_code', b.subject_code, 'awarded_at', b.awarded_at,
      'period', case when b.academic_year is null then null else jsonb_build_object('academic_year', b.academic_year, 'term', b.term) end
    ) order by b.scope) from best b), '[]'::jsonb)
  ) into result;
  return result;
end $fn$;

revoke all on function quizbox_league.require_academic_passport_on() from public, anon, authenticated;
revoke all on function public.league_academic_passport(uuid) from public, anon, authenticated;
grant execute on function public.league_academic_passport(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
