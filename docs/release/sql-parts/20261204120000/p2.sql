-- ---------------------------------------------------------------------------------------------------------------------------------- one derivation for backfill and sync
-- What the existing data says about each active student (or one student when p_user is given). Same rules and columns as the backfill plan in slice B; the plan is now
-- this function restricted to learners without any enrolment, so the two can never drift apart.
create or replace function quizbox_league.derive_cohort(p_user uuid default null)
returns table(learner_user_id uuid, market_id uuid, institution_id uuid, class_id uuid, level_code text, valid_from date, basis text, flags text[], skip_reason text)
language sql stable security definer set search_path = '' as $fn$
  with sp as (
    select s.id as sp_id, s.user_id, s.created_at,
           coalesce(s.institution_id, (select d.institution_id from public.school_directory d where d.id = s.school_directory_id)) as prof_inst,
           quizbox_league.profile_level(s.grade_code, s.grade::text) as raw_level
      from public.student_profiles s
     where (p_user is null or s.user_id = p_user)
       and lower(s.status::text) = 'active' and s.archived_at is null and s.erased_at is null
       and exists (select 1 from public.profiles p where p.id = s.user_id)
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

create or replace function quizbox_league.backfill_plan()
returns table(learner_user_id uuid, market_id uuid, institution_id uuid, class_id uuid, level_code text, valid_from date, basis text, flags text[], skip_reason text)
language sql stable security definer set search_path = '' as $fn$
  select d.* from quizbox_league.derive_cohort(null) d
   where not exists (select 1 from quizbox_league.learner_enrolments e where e.learner_user_id = d.learner_user_id)
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the sync
-- Brings one learner's CURRENT enrolment in line with the data. Returns the new current row when it changed something, otherwise null.
create or replace function quizbox_league.sync_learner(p_user uuid) returns quizbox_league.learner_enrolments language plpgsql security definer set search_path = '' as $fn$
declare d record; cur quizbox_league.learner_enrolments; ne quizbox_league.learner_enrolments; eff date; why text; src text; v text; old_seq integer; new_seq integer;
begin
  select * into d from quizbox_league.derive_cohort(p_user);
  select * into cur from quizbox_league.learner_enrolments where learner_user_id = p_user and valid_to is null for update;

  if d.learner_user_id is null then                    -- not an active student any more
    if cur.id is not null then
      eff := greatest(current_date, cur.valid_from + 1);
      perform quizbox_league.close_current(p_user, eff, 'WITHDRAWN');
      perform quizbox_core.audit('league.sync', 'learner_enrolment', cur.id, jsonb_build_object('learner', p_user, 'action', 'withdrawn', 'on', eff));
    end if;
    return null;
  end if;
  if d.skip_reason is not null then return null; end if;   -- cannot be placed without guessing: left as is, shown by league_reconcile_report

  if cur.id is not null and cur.institution_id is not distinct from d.institution_id and cur.class_id is not distinct from d.class_id
     and cur.level_code = d.level_code and cur.market_id = d.market_id then
    return null;
  end if;

  v := case when d.institution_id is not null and quizbox_league.is_student_member(d.institution_id, p_user) then 'VERIFIED' else 'SELF_DECLARED' end;
  if cur.id is null then
    eff := greatest(current_date, coalesce((select max(e.valid_to) from quizbox_league.learner_enrolments e where e.learner_user_id = p_user), current_date));
    why := null; src := 'SYNC';
  else
    eff := greatest(current_date, cur.valid_from + 1);
    select a.sequence_no into old_seq from public.academic_levels a where a.code = cur.level_code;
    select a.sequence_no into new_seq from public.academic_levels a where a.code = d.level_code;
    why := case when cur.institution_id is distinct from d.institution_id then 'TRANSFER'
                when cur.level_code <> d.level_code then case when coalesce(new_seq, 0) > coalesce(old_seq, 0) then 'PROMOTION' else 'CORRECTION' end
                when cur.class_id is distinct from d.class_id then 'CLASS_CHANGE'
                else 'CORRECTION' end;
    src := case when why in ('TRANSFER', 'PROMOTION') then why else 'SYNC' end;
    perform quizbox_league.close_current(p_user, eff, why);
  end if;
  insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, valid_from, verification, source, created_by)
  values (p_user, d.market_id, d.institution_id, d.class_id, d.level_code, eff, v, src, auth.uid()) returning * into ne;
  perform quizbox_core.audit('league.sync', 'learner_enrolment', ne.id, jsonb_build_object('learner', p_user, 'action', coalesce(why, 'enrolled'), 'on', eff,
    'from_institution', cur.institution_id, 'to_institution', ne.institution_id, 'from_level', cur.level_code, 'to_level', ne.level_code));
  return ne;
end $fn$;
