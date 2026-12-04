-- QuizBox Academic League, Phase 01 (slice B): backfill of learner enrolments from existing data (migration M2).
-- Builds on 20261204100000_league_hierarchy_foundation.sql. Adds ONLY:
--   * one nullable column quizbox_league.learner_enrolments.basis (where the start date of a backfilled row came from);
--   * private helpers that work out, for every active student, the school, class, level, market and start date the existing data implies;
--   * three administrator-only functions: league_backfill_preview (dry run, changes nothing), league_backfill_apply (writes in batches, needs confirmation),
--     league_reconcile_report (counts where the League enrolment and the student profile disagree).
-- No existing table, function or policy is changed, and the application does not read enrolments yet, so applying this changes no screen.
-- Rules: every backfilled row is verification RECONSTRUCTED and source BACKFILL (the dates and sometimes the school are inferred, so they are never shown as verified);
-- a learner who already has any enrolment is never touched; archived, erased and inactive profiles are skipped; a learner whose level or market cannot be determined,
-- or whose school and profile disagree on the market, is skipped and reported instead of guessed. Re-running is safe: it only adds learners not yet enrolled.
-- Ships OFF behind the same flag, flags.league_hierarchy (flag off: every function refuses with QB_FEATURE_DISABLED).
-- Rollback: supabase/rollback/league_enrolment_backfill.sql (removes the functions; backfilled rows are kept unless the owner runs the optional block in that file).


alter table quizbox_league.learner_enrolments add column if not exists basis text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'learner_enrolments_basis_check' and conrelid = 'quizbox_league.learner_enrolments'::regclass) then
    alter table quizbox_league.learner_enrolments add constraint learner_enrolments_basis_check check (basis is null or basis in ('LEVEL_HISTORY', 'CLASS_JOIN', 'PROFILE_CREATED'));
  end if;
end $$;

-- The level a student profile implies: grade_code first, then the legacy grade value. The legacy code B10 means SHS 1 (same rule as quizbox_market.student_grade_code).
create or replace function quizbox_league.profile_level(p_grade_code text, p_grade text) returns text language sql immutable set search_path = '' as $fn$
  select nullif(case when upper(coalesce(nullif(btrim(p_grade_code), ''), p_grade)) = 'B10' then 'SHS1' else upper(coalesce(nullif(btrim(p_grade_code), ''), p_grade)) end, '')
$fn$;

-- What the backfill would do, one row per active student who has no enrolment yet. Nothing is written here.
--   school: student_profiles.institution_id, else the institution linked to the school the student picked in the directory, else the institution of the student's active class
--   class:  the most recently joined active class, kept only if it belongs to the chosen school and (when it has a grade) matches the level
--   level:  must exist and be active in academic_levels
--   market: the market of the school's geography mapping, else the profile's primary or default market, else the only active market membership
--   start:  the latest promotion into the current level, else the date the class was joined, else the date the profile was created (never later than today)
-- flags are informational; skip_reason is set when the learner cannot be placed without guessing (LEVEL_UNKNOWN, MARKET_UNKNOWN, MARKET_CONFLICT).
create or replace function quizbox_league.backfill_plan()
returns table(learner_user_id uuid, market_id uuid, institution_id uuid, class_id uuid, level_code text, valid_from date, basis text, flags text[], skip_reason text)
language sql stable security definer set search_path = '' as $fn$
  with sp as (
    select s.id as sp_id, s.user_id, s.created_at,
           coalesce(s.institution_id, (select d.institution_id from public.school_directory d where d.id = s.school_directory_id)) as prof_inst,
           quizbox_league.profile_level(s.grade_code, s.grade::text) as raw_level
      from public.student_profiles s
     where lower(s.status::text) = 'active' and s.archived_at is null and s.erased_at is null
       and exists (select 1 from public.profiles p where p.id = s.user_id)
       and not exists (select 1 from quizbox_league.learner_enrolments e where e.learner_user_id = s.user_id)
  ), lv as (
    select sp.*, (select a.code from public.academic_levels a where upper(a.code) = sp.raw_level and a.is_active limit 1) as lvl from sp
  ), cl as (
    select lv.*, c.cm_class, c.cm_joined, c.n_active, c.c_inst, c.c_grade
      from lv left join lateral (
        select m.class_id as cm_class, m.joined_at::date as cm_joined, k.institution_id as c_inst, k.grade_code as c_grade, count(*) over () as n_active
          from public.class_memberships m join public.classes k on k.id = m.class_id
         where m.student_user_id = lv.user_id and m.status::text = 'active'
         order by m.joined_at desc limit 1) c on true
  ), res as (
    select cl.*, coalesce(cl.prof_inst, cl.c_inst) as inst,
           (cl.cm_class is not null and cl.c_inst is not distinct from coalesce(cl.prof_inst, cl.c_inst)
              and (cl.c_grade is null or upper(cl.c_grade) = upper(cl.lvl))) as class_kept
      from cl
  ), mk as (
    select res.*, g.market_id as geo_market,
           coalesce(pr.primary_market_id, pr.default_market_id,
                    (select (array_agg(m.market_id))[1] from public.user_market_memberships m where m.user_id = res.user_id and m.active having count(*) = 1)) as prof_market
      from res left join quizbox_league.institution_geo g on g.institution_id = res.inst
               left join public.profiles pr on pr.id = res.user_id
  ), fin as (
    select mk.*, (select max(h.promoted_at)::date from public.student_level_history h
                   where h.student_id = mk.sp_id and upper(h.to_level) = upper(mk.lvl) and h.promotion_status = 'promoted') as promo_on
      from mk
  )
  select fin.user_id,
         coalesce(fin.geo_market, fin.prof_market),
         fin.inst,
         case when fin.class_kept then fin.cm_class end,
         fin.lvl,
         least(coalesce(fin.promo_on, case when fin.class_kept then fin.cm_joined end, fin.created_at::date), current_date),
         case when fin.promo_on is not null then 'LEVEL_HISTORY' when fin.class_kept then 'CLASS_JOIN' else 'PROFILE_CREATED' end,
         array_remove(array[
           case when fin.prof_inst is null and fin.c_inst is not null then 'SCHOOL_FROM_CLASS' end,
           case when fin.cm_class is not null and fin.c_inst is distinct from fin.inst then 'CLASS_OTHER_SCHOOL' end,
           case when fin.cm_class is not null and fin.c_inst is not distinct from fin.inst and not fin.class_kept then 'CLASS_LEVEL_MISMATCH' end,
           case when coalesce(fin.n_active, 0) > 1 then 'MULTIPLE_CLASSES' end,
           case when fin.inst is null then 'NO_SCHOOL' end], null),
         case when fin.lvl is null then 'LEVEL_UNKNOWN'
              when coalesce(fin.geo_market, fin.prof_market) is null then 'MARKET_UNKNOWN'
              when fin.geo_market is not null and fin.prof_market is not null and fin.geo_market <> fin.prof_market then 'MARKET_CONFLICT' end
    from fin
$fn$;
