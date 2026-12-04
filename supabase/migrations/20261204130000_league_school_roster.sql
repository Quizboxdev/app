-- QuizBox Academic League, Phase 01 (slice D): the read functions the school-staff screens need.
-- Adds two read-only functions and nothing else: no table, column, trigger or policy changes, no data is written.
--   * public.league_my_schools()   the schools the caller may manage the League roster of (verified school staff), or, for an administrator, every school already linked to a market;
--   * public.league_school_roster(school, limit, offset)   a school's learners with each learner's current enrolment, plus the school's classes and the active levels the forms need.
-- Who is on the roster: every active student member of the school, plus anyone whose current enrolment is at the school (for example a member who has since left).
-- Privacy: school staff see their own school's learners only. A member who is currently enrolled at ANOTHER school is shown as "elsewhere" with no detail of that school.
-- Same flag as slice A (flags.league_hierarchy): off means every call refuses with QB_FEATURE_DISABLED. Reads are not written to the audit log, like the other read functions.
-- Rollback: supabase/rollback/league_school_roster.sql
begin;

create or replace function public.league_my_schools() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare adm boolean;
begin
  perform quizbox_league.require_on();
  adm := quizbox_league.is_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'market_id', g.market_id, 'is_staff', quizbox_league.staff_of(i.id)) order by i.name, i.id)
      from (select s.id, s.name from public.institutions s
             where (s.id in (select m.institution_id from public.institution_memberships m
                              where m.user_id = auth.uid() and lower(m.status::text) = 'active' and lower(m.role::text) in ('teacher', 'admin', 'owner'))
                    and quizbox_league.staff_of(s.id))
                or (adm and exists (select 1 from quizbox_league.institution_geo g2 where g2.institution_id = s.id))
             order by s.name, s.id limit 500) i
      left join quizbox_league.institution_geo g on g.institution_id = i.id), '[]'::jsonb);
end $fn$;

create or replace function public.league_school_roster(p_institution uuid, p_limit integer default 200, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare school record; res jsonb;
begin
  perform quizbox_league.require_on();
  if p_institution is null or not (quizbox_league.is_admin() or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 or p_offset is null or p_offset < 0 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  select i.id, i.name into school from public.institutions i where i.id = p_institution;
  if not found then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;

  with people as (
    select m.user_id as uid from public.institution_memberships m
     where m.institution_id = p_institution and lower(m.status::text) = 'active' and lower(m.role::text) = 'student'
    union
    select e.learner_user_id from quizbox_league.learner_enrolments e where e.institution_id = p_institution and e.valid_to is null
  ), b as (
    select p.uid, coalesce(nullif(btrim(pr.full_name), ''), 'Unnamed learner') as full_name,
           exists (select 1 from public.institution_memberships m where m.institution_id = p_institution and m.user_id = p.uid and lower(m.status::text) = 'active' and lower(m.role::text) = 'student') as is_member,
           case when e.id is null then 'NOT_ENROLLED' when e.institution_id is not distinct from p_institution then 'ENROLLED' else 'ELSEWHERE' end as status,
           e.level_code, e.section, e.class_id, e.verification, e.source, e.valid_from
      from people p
      join public.profiles pr on pr.id = p.uid
      left join quizbox_league.learner_enrolments e on e.learner_user_id = p.uid and e.valid_to is null
  ), pg as (
    select * from b order by lower(b.full_name), b.uid limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'school', jsonb_build_object('id', school.id, 'name', school.name, 'market_id', (select g.market_id from quizbox_league.institution_geo g where g.institution_id = p_institution)),
    'counts', (select jsonb_build_object('total', count(*), 'enrolled', count(*) filter (where status = 'ENROLLED'), 'not_enrolled', count(*) filter (where status = 'NOT_ENROLLED'), 'elsewhere', count(*) filter (where status = 'ELSEWHERE')) from b),
    'learners', coalesce((select jsonb_agg(jsonb_build_object(
        'learner_user_id', pg.uid, 'name', pg.full_name, 'is_member', pg.is_member, 'status', pg.status,
        'enrolment', case when pg.status = 'ENROLLED' then jsonb_build_object('level_code', pg.level_code, 'section', pg.section, 'class_id', pg.class_id,
                         'class_name', (select c.class_name from public.classes c where c.id = pg.class_id), 'verification', pg.verification, 'source', pg.source, 'valid_from', pg.valid_from) end,
        'suggested_level', case when pg.status = 'NOT_ENROLLED' then
                         (select a.code from public.student_profiles s join public.academic_levels a on upper(a.code) = quizbox_league.profile_level(s.grade_code, s.grade::text) and a.is_active where s.user_id = pg.uid limit 1) end)
        order by lower(pg.full_name), pg.uid) from pg), '[]'::jsonb),
    'classes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.class_name, 'level_code', c.grade_code) order by c.class_name, c.id)
                           from (select k.id, k.class_name, k.grade_code from public.classes k where k.institution_id = p_institution and lower(k.status::text) = 'active' order by k.class_name, k.id limit 200) c), '[]'::jsonb),
    'levels', coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'label', a.label, 'sequence_no', a.sequence_no) order by a.sequence_no) from public.academic_levels a where a.is_active), '[]'::jsonb))
  into res;
  return res;
end $fn$;

revoke all on function public.league_my_schools(), public.league_school_roster(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.league_my_schools(), public.league_school_roster(uuid, integer, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
