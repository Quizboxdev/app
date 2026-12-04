-- ---------------------------------------------------------------------------------------------------------------------------------- enrolments
-- Shared by enrol, transfer and promote. Checks who may act, that the class belongs to the school, and decides how far the school link is proven.
create or replace function quizbox_league.open_enrolment(p_learner uuid, p_institution uuid, p_class uuid, p_level text, p_section text, p_from date, p_market uuid, p_source text, p_verification text)
returns quizbox_league.learner_enrolments language plpgsql security definer set search_path = '' as $fn$
declare adm boolean := quizbox_league.is_admin(); v text; m uuid; c record; e quizbox_league.learner_enrolments;
begin
  if not exists (select 1 from public.profiles where id = p_learner) then raise exception 'LG_LEARNER_NOT_FOUND' using errcode = 'P0002'; end if;
  if not (adm or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_institution is not null and not exists (select 1 from public.institutions where id = p_institution) then raise exception 'LG_SCHOOL_NOT_FOUND' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.academic_levels where code = p_level and is_active) then raise exception 'LG_LEVEL_UNKNOWN' using errcode = '22023'; end if;
  if p_class is not null then
    select id, institution_id, grade_code into c from public.classes where id = p_class;
    if not found or c.institution_id is distinct from p_institution then raise exception 'LG_CLASS_NOT_IN_SCHOOL' using errcode = '22023'; end if;
    if c.grade_code is not null and upper(c.grade_code) <> upper(p_level) then raise exception 'LG_CLASS_LEVEL_MISMATCH' using errcode = '22023'; end if;
  end if;
  -- Staff may only place learners who are already active student members of their school; only administrators may place anyone else.
  if not adm and not quizbox_league.is_student_member(p_institution, p_learner) then raise exception 'LG_LEARNER_NOT_MEMBER' using errcode = '42501'; end if;
  m := coalesce(p_market, (select g.market_id from quizbox_league.institution_geo g where g.institution_id = p_institution));
  if m is null then raise exception 'LG_MARKET_UNKNOWN' using errcode = '22023'; end if;
  if p_institution is not null and exists (select 1 from quizbox_league.institution_geo g where g.institution_id = p_institution and g.market_id <> m) then raise exception 'LG_MARKET_MISMATCH' using errcode = '22023'; end if;
  v := case when p_institution is not null and quizbox_league.is_student_member(p_institution, p_learner) then 'VERIFIED' else 'SELF_DECLARED' end;
  if adm and p_verification is not null then v := p_verification; end if;
  insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, section, valid_from, verification, source, created_by)
  values (p_learner, m, p_institution, p_class, p_level, nullif(btrim(p_section), ''), p_from, v, p_source, auth.uid()) returning * into e;
  return e;
end $fn$;

create or replace function public.league_enrol(p_learner uuid, p_institution uuid, p_class uuid, p_level text, p_section text default null, p_from date default null, p_market uuid default null, p_verification text default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  e := quizbox_league.open_enrolment(p_learner, p_institution, p_class, p_level, p_section, coalesce(p_from, current_date), p_market, case when quizbox_league.is_admin() then 'ADMIN' else 'SCHOOL_STAFF' end, p_verification);
  perform quizbox_core.audit('league.enrol', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'institution', p_institution, 'level', p_level, 'verification', e.verification));
  return quizbox_league.enrolment_json(e);
end $fn$;

create or replace function quizbox_league.close_current(p_learner uuid, p_on date, p_reason text) returns quizbox_league.learner_enrolments language plpgsql security definer set search_path = '' as $fn$
declare cur quizbox_league.learner_enrolments;
begin
  select * into cur from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null for update;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if p_on <= cur.valid_from then raise exception 'LG_DATE_BEFORE_START' using errcode = '22023'; end if;
  update quizbox_league.learner_enrolments set valid_to = p_on, end_reason = p_reason, ended_by = auth.uid(), ended_at = now() where id = cur.id returning * into cur;
  return cur;
end $fn$;

-- Moves a learner to another school. The old row is closed, never changed, so results from the old school stay with the old school.
-- Allowed for administrators and for staff of the RECEIVING school (who must already hold the learner as an active student member).
create or replace function public.league_transfer(p_learner uuid, p_institution uuid, p_class uuid, p_level text default null, p_section text default null, p_on date default null, p_market uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); old quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  if p_institution is null then raise exception 'LG_SCHOOL_REQUIRED' using errcode = '22023'; end if;
  select * into old from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if old.institution_id is not distinct from p_institution then raise exception 'LG_SAME_SCHOOL' using errcode = '22023'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(p_institution)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  perform quizbox_league.close_current(p_learner, d, 'TRANSFER');
  e := quizbox_league.open_enrolment(p_learner, p_institution, p_class, coalesce(p_level, old.level_code), p_section, d, p_market, 'TRANSFER', null);
  perform quizbox_core.audit('league.transfer', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'from_institution', old.institution_id, 'to_institution', p_institution, 'on', d));
  return quizbox_league.enrolment_json(e);
end $fn$;

-- Moves a learner to a later level in the same school (for example Basic 7 to Basic 8). The old row is closed; achievements stay attached to the old cohort.
create or replace function public.league_promote(p_learner uuid, p_to_level text, p_section text default null, p_class uuid default null, p_on date default null)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d date := coalesce(p_on, current_date); old quizbox_league.learner_enrolments; e quizbox_league.learner_enrolments; a int; b int;
begin
  perform quizbox_league.require_on();
  select * into old from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  if not found then raise exception 'LG_NO_CURRENT_ENROLMENT' using errcode = 'P0002'; end if;
  if not (quizbox_league.is_admin() or quizbox_league.staff_of(old.institution_id)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select sequence_no into a from public.academic_levels where code = old.level_code;
  select sequence_no into b from public.academic_levels where code = p_to_level and is_active;
  if b is null then raise exception 'LG_LEVEL_UNKNOWN' using errcode = '22023'; end if;
  if a is null or b <= a then raise exception 'LG_NOT_A_PROMOTION' using errcode = '22023'; end if;
  perform quizbox_league.close_current(p_learner, d, 'PROMOTION');
  e := quizbox_league.open_enrolment(p_learner, old.institution_id, p_class, p_to_level, p_section, d, old.market_id, 'PROMOTION', case when quizbox_league.is_admin() then old.verification else null end);
  perform quizbox_core.audit('league.promote', 'learner_enrolment', e.id, jsonb_build_object('learner', p_learner, 'from_level', old.level_code, 'to_level', p_to_level, 'on', d));
  return quizbox_league.enrolment_json(e);
end $fn$;
