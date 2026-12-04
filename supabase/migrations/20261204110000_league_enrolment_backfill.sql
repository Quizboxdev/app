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
begin;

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

-- Dry run. Changes nothing. Pass a market to see what would be created for it (learners whose market cannot be determined are always shown), or null for the whole platform.
create or replace function public.league_backfill_preview(p_market uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with plan as (select * from quizbox_league.backfill_plan() p where p_market is null or p.market_id = p_market or p.market_id is null)
  select jsonb_build_object(
    'already_enrolled', (select count(distinct e.learner_user_id) from quizbox_league.learner_enrolments e where p_market is null or e.market_id = p_market),
    'not_yet_enrolled', (select count(*) from plan),
    'would_create', (select count(*) from plan where skip_reason is null),
    'skipped', coalesce((select jsonb_object_agg(s.skip_reason, s.n) from (select skip_reason, count(*) n from plan where skip_reason is not null group by 1) s), '{}'::jsonb),
    'by_start_basis', coalesce((select jsonb_object_agg(s.basis, s.n) from (select basis, count(*) n from plan where skip_reason is null group by 1) s), '{}'::jsonb),
    'by_flag', coalesce((select jsonb_object_agg(s.f, s.n) from (select f, count(*) n from plan, unnest(flags) f where skip_reason is null group by 1) s), '{}'::jsonb),
    'with_school', (select count(*) from plan where skip_reason is null and institution_id is not null),
    'with_class', (select count(*) from plan where skip_reason is null and class_id is not null)) into r;
  return r;
end $fn$;

-- Writes enrolments for learners the preview would create, in batches (default 500, at most 5000) so a large school list never holds one long transaction.
-- Run it again until remaining is 0. Needs p_confirm = true. Every row is RECONSTRUCTED / BACKFILL; the audit log records each batch.
create or replace function public.league_backfill_apply(p_market uuid, p_confirm boolean default false, p_limit integer default 500) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare n integer; left_n integer;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not coalesce(p_confirm, false) then raise exception 'LG_CONFIRMATION_REQUIRED' using errcode = '22023'; end if;
  if not exists (select 1 from public.markets where id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  with todo as (select * from quizbox_league.backfill_plan() p where p.market_id = p_market and p.skip_reason is null order by p.learner_user_id limit p_limit),
       ins as (insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, valid_from, verification, source, basis, created_by)
               select t.learner_user_id, t.market_id, t.institution_id, t.class_id, t.level_code, t.valid_from, 'RECONSTRUCTED', 'BACKFILL', t.basis, auth.uid() from todo t returning 1)
  select count(*) into n from ins;
  select count(*) into left_n from quizbox_league.backfill_plan() p where p.market_id = p_market and p.skip_reason is null;
  perform quizbox_core.audit('league.backfill_apply', 'market', p_market, jsonb_build_object('created', n, 'remaining', left_n, 'batch_limit', p_limit));
  return jsonb_build_object('created', n, 'remaining', left_n);
end $fn$;

-- Where the League enrolment and the student profile disagree, for one market. Counts plus up to 20 example learner ids per kind. Changes nothing.
--   school_differs:  the current enrolment names another school than the profile (or one names none)
--   level_differs:   the current enrolment has another level than the profile
--   profile_inactive: a current enrolment exists for a student whose profile is no longer active (the enrolment should be ended by a person)
create or replace function public.league_reconcile_report(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with cur as (
    select e.learner_user_id, e.institution_id as e_inst, e.level_code as e_level, s.user_id is not null as has_profile,
           (lower(s.status::text) = 'active' and s.archived_at is null and s.erased_at is null) as p_active,
           coalesce(s.institution_id, (select d.institution_id from public.school_directory d where d.id = s.school_directory_id)) as p_inst,
           quizbox_league.profile_level(s.grade_code, s.grade::text) as p_level
      from quizbox_league.learner_enrolments e left join public.student_profiles s on s.user_id = e.learner_user_id
     where e.market_id = p_market and e.valid_to is null
  ), k as (
    select learner_user_id, 'school_differs' as kind from cur where has_profile and p_active and e_inst is distinct from p_inst
    union all select learner_user_id, 'level_differs' from cur where has_profile and p_active and p_level is not null and upper(e_level) <> p_level
    union all select learner_user_id, 'profile_inactive' from cur where not has_profile or not p_active
  )
  select jsonb_build_object(
    'current_enrolments', (select count(*) from cur),
    'counts', coalesce((select jsonb_object_agg(x.kind, x.n) from (select kind, count(*) n from k group by 1) x), '{}'::jsonb),
    'examples', coalesce((select jsonb_object_agg(x.kind, x.ids) from (select kind, jsonb_agg(learner_user_id) ids from (select kind, learner_user_id, row_number() over (partition by kind order by learner_user_id) rn from k) y where rn <= 20 group by 1) x), '{}'::jsonb)) into r;
  return r;
end $fn$;

-- The enrolment JSON gains the start-date basis (null for rows that were not backfilled).
create or replace function quizbox_league.enrolment_json(e quizbox_league.learner_enrolments) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'enrolment_id', e.id, 'learner_user_id', e.learner_user_id, 'market_id', e.market_id, 'institution_id', e.institution_id, 'class_id', e.class_id,
    'level_code', e.level_code, 'section', e.section, 'valid_from', e.valid_from, 'valid_to', e.valid_to, 'verification', e.verification, 'source', e.source, 'basis', e.basis, 'end_reason', e.end_reason,
    'region', (select jsonb_build_object('id', r.id, 'key', r.key, 'name', r.name) from quizbox_league.institution_geo g join quizbox_league.regions r on r.id = g.region_id where g.institution_id = e.institution_id),
    'district', (select jsonb_build_object('id', d.id, 'key', d.key, 'name', d.name) from quizbox_league.institution_geo g join quizbox_league.districts d on d.id = g.district_id where g.institution_id = e.institution_id),
    'entered_period', (select jsonb_build_object('id', p.id, 'academic_year', p.academic_year, 'term', p.term) from quizbox_league.academic_periods p
                         where p.market_id = e.market_id and p.starts_on <= e.valid_from and e.valid_from < p.ends_on limit 1))
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.profile_level(text, text) from public, anon, authenticated;
revoke all on function quizbox_league.backfill_plan() from public, anon, authenticated;
revoke all on function quizbox_league.enrolment_json(quizbox_league.learner_enrolments) from public, anon, authenticated;
revoke all on function public.league_backfill_preview(uuid) from public, anon, authenticated;
revoke all on function public.league_backfill_apply(uuid, boolean, integer) from public, anon, authenticated;
revoke all on function public.league_reconcile_report(uuid) from public, anon, authenticated;
grant execute on function public.league_backfill_preview(uuid), public.league_backfill_apply(uuid, boolean, integer), public.league_reconcile_report(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
