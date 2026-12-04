-- Ends the current enrolment without opening another (learner left, or an entry was wrong). Wrong entries are corrected by ending them as CORRECTION and enrolling again, never by editing.
create or replace function public.league_end_enrolment(p_learner uuid, p_reason text, p_on date default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare cur quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  if p_reason not in ('WITHDRAWN', 'CORRECTION') then raise exception 'LG_REASON_INVALID' using errcode = '22023'; end if;
  select * into cur from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(cur.institution_id)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  e := quizbox_league.close_current(p_learner, coalesce(p_on, current_date), p_reason);
  perform quizbox_core.audit('league.end_enrolment', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'reason', p_reason));
  return quizbox_league.enrolment_json(e);
end $fn$;

-- The cohort a learner belonged to on a date. Returns null when there was none, or when the caller may not see it.
create or replace function public.league_cohort_at(p_learner uuid, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  select * into e from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_from <= d and d < coalesce(valid_to, 'infinity'::date);
  if not found then return null; end if;
  if not (quizbox_league.sees_all(p_learner) or quizbox_league.staff_of(e.institution_id)) then return null; end if;
  return quizbox_league.enrolment_json(e) || jsonb_build_object('cohort_key', concat_ws(':', e.market_id, coalesce(e.institution_id::text, 'none'), e.level_code,
    (select p.academic_year || '-T' || p.term from quizbox_league.academic_periods p where p.market_id = e.market_id and p.starts_on <= d and d < p.ends_on limit 1)));
end $fn$;

create or replace function public.league_enrolment_history(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare all_rows boolean;
begin
  perform quizbox_league.require_on();
  all_rows := quizbox_league.sees_all(p_learner);
  return coalesce((select jsonb_agg(quizbox_league.enrolment_json(e) order by e.valid_from)
                     from quizbox_league.learner_enrolments e where e.learner_user_id = p_learner and (all_rows or quizbox_league.staff_of(e.institution_id))), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'quizbox_league' or (n.nspname = 'public' and p.proname like 'league\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
grant execute on function public.league_region_create(uuid, text, text), public.league_district_create(uuid, text, text), public.league_regions(uuid), public.league_geo_set(uuid, uuid, uuid),
  public.league_geo_preview(uuid), public.league_geo_apply(uuid, boolean), public.league_period_create(uuid, text, int, date, date), public.league_periods(uuid),
  public.league_enrol(uuid, uuid, uuid, text, text, date, uuid, text), public.league_transfer(uuid, uuid, uuid, text, text, date, uuid), public.league_promote(uuid, text, text, uuid, date),
  public.league_end_enrolment(uuid, text, date), public.league_cohort_at(uuid, date), public.league_enrolment_history(uuid) to authenticated;


notify pgrst, 'reload schema';
