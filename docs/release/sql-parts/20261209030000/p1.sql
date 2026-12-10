-- Academic League Phase 10, slice E: the academic passport's subject mastery history (read only).
-- For each CLOSED academic period, returns the learner's latest stored OFFICIAL overall mastery index (QMI) and, from the same stored result, how each subject went
-- (mastery, accuracy, coverage, counted and required questions). It reads quizbox_league.index_results, the append-only evidence of slice L; it computes and writes nothing.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress (quizbox_league.sees_all, as the cabinet and passport).
-- Not returned: the policy version, hash, fingerprint, who worked it out, revision reasons, per-topic detail, time figures, other learners.
-- Not in this slice: practice and competition activity, growth, curriculum coverage, interventions, historical rankings, sharing and verification.
-- Closed until the owner enables flags.league_passport_mastery_v1 (which also needs the hierarchy and stored-results flags).
-- Rollback: supabase/rollback/league_passport_mastery.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_passport_mastery_v1', 'false'::jsonb,
       'Academic League: subject mastery history in the learner''s academic passport, from stored official results of closed periods (needs the hierarchy and stored-results flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_passport_mastery_v1' and scope_type = 'global');

create or replace function quizbox_league.require_passport_mastery_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_passport_mastery_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- One entry per CLOSED period (ends_on before today). Of all stored QMI results for the period, under any policy version, the most recently worked out one is the learner's
-- current result; if that one is PROVISIONAL the period is not shown (a provisional figure is never presented as mastery). Newest period first.
create or replace function public.league_passport_mastery(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare result jsonb;
begin
  perform quizbox_league.require_passport_mastery_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'periods', '[]'::jsonb, 'counts', null);
  end if;
  with latest as (
    select distinct on (r.period_id) r.period_id, r.status, r.value, r.computed_at, r.document
    from quizbox_league.index_results r
    where r.learner_user_id = p_learner and r.index_code = 'QMI'
    order by r.period_id, r.computed_at desc, r.revision_no desc, r.id
  ), shown as (
    select l.*, p.academic_year, p.term, p.starts_on
    from latest l join quizbox_league.academic_periods p on p.id = l.period_id
    where l.status = 'OFFICIAL' and p.ends_on < current_date
  ), subj as (
    select s.period_id,
           jsonb_agg(jsonb_build_object(
             'title', x ->> 'title', 'weight', x -> 'weight', 'status', x ->> 'status', 'mastery', x -> 'mastery', 'accuracy_pct', x -> 'accuracy_pct',
             'coverage_pct', x -> 'coverage_pct', 'counted_questions', x -> 'counted_questions', 'required_questions', x -> 'required_questions'
           ) order by (x ->> 'weight')::numeric desc nulls last, x ->> 'title') as j,
           count(*) as n
    from shown s cross join lateral jsonb_array_elements(coalesce(s.document -> 'subjects', '[]'::jsonb)) x
    group by s.period_id
  )
  select jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'counts', jsonb_build_object('periods', (select count(*) from shown), 'subjects', (select coalesce(sum(n), 0) from subj)),
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
      'period', jsonb_build_object('academic_year', s.academic_year, 'term', s.term),
      'qmi', jsonb_build_object('value', s.value, 'computed_at', s.computed_at),
      'subjects', coalesce(b.j, '[]'::jsonb)
    ) order by s.starts_on desc, s.period_id) from shown s left join subj b on b.period_id = s.period_id), '[]'::jsonb)
  ) into result;
  return result;
end $fn$;

revoke all on function quizbox_league.require_passport_mastery_on() from public, anon, authenticated;
revoke all on function public.league_passport_mastery(uuid) from public, anon, authenticated;
grant execute on function public.league_passport_mastery(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
