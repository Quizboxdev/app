-- Rollback of 20261204120000_league_enrolment_sync.sql (slice C). Run it BEFORE the rollbacks of slices B and A if all are to be undone.
-- Stops the sync and restores the slice A history guard, the slice B backfill plan and the original foreign key.
-- It does NOT delete enrolments the sync wrote (history is never deleted by a function) and leaves the two widened value lists (source SYNC, end reason CLASS_CHANGE) in place:
-- they are harmless, and narrowing them would fail while rows that use them exist.
-- After this, deleting a user account that has enrolments is blocked again by the foreign key, as it was after slice A.
begin;
drop trigger if exists league_sync_student_profiles on public.student_profiles;
drop trigger if exists league_sync_class_memberships on public.class_memberships;
drop function if exists public.league_sync_learner(uuid);
drop function if exists quizbox_league.sync_trigger();
drop function if exists quizbox_league.sync_learner(uuid);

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
drop function if exists quizbox_league.derive_cohort(uuid);
revoke all on function quizbox_league.backfill_plan() from public, anon, authenticated;

alter table quizbox_league.learner_enrolments drop constraint if exists learner_enrolments_learner_user_id_fkey;
alter table quizbox_league.learner_enrolments add constraint learner_enrolments_learner_user_id_fkey foreign key (learner_user_id) references public.profiles(id);

create or replace function quizbox_league.enrolment_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
  if tg_op = 'UPDATE' then
    if old.valid_to is not null then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
    if (to_jsonb(new) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') is distinct from (to_jsonb(old) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') then
      raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000';
    end if;
  end if;
  if exists (select 1 from quizbox_league.learner_enrolments e
              where e.learner_user_id = new.learner_user_id and e.id <> new.id
                and e.valid_from < coalesce(new.valid_to, 'infinity'::date) and new.valid_from < coalesce(e.valid_to, 'infinity'::date)) then
    raise exception 'LG_ENROLMENT_OVERLAP' using errcode = '23P01';
  end if;
  return new;
end $fn$;

delete from public.platform_settings where scope_type = 'global' and key = 'flags.league_enrolment_sync';
commit;
notify pgrst, 'reload schema';
