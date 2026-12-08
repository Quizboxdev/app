-- Academic League Phase 09D: teacher-assigned class insight scope.
-- Reuses the verified school aggregate reader, but only after the database
-- proves that the caller is the assigned teacher of the selected class.
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_teacher_dashboard_v1', 'false'::jsonb,
       'Academic League: teacher-assigned class insights (needs the verified school dashboard chain)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_teacher_dashboard_v1' and scope_type = 'global');

create or replace function quizbox_league.require_teacher_dashboard_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_school_dashboard_on();
  if not coalesce(quizbox_core.flag('flags.league_teacher_dashboard_v1'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

create or replace function public.league_teacher_classes(p_institution uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_teacher_dashboard_on();
  if p_institution is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.class_name, 'level_code', c.grade_code,
      'institution_id', c.institution_id
    ) order by c.class_name, c.id)
    from public.classes c
    where c.institution_id = p_institution
      and c.teacher_user_id = auth.uid()
      and lower(c.status::text) = 'active'
  ), '[]'::jsonb);
end $fn$;

create or replace function public.league_teacher_dashboard_for(p_class uuid, p_period uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare institution uuid;
begin
  perform quizbox_league.require_teacher_dashboard_on();
  if p_class is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select c.institution_id into institution
    from public.classes c
   where c.id = p_class and c.teacher_user_id = auth.uid() and lower(c.status::text) = 'active';
  if institution is null then raise exception 'LG_CLASS_NOT_FOUND' using errcode = 'P0002'; end if;
  -- The existing reader remains the single aggregate implementation. The
  -- class-owner check above is the additional teacher boundary.
  return public.league_school_dashboard_for(institution, p_period, p_class, null);
end $fn$;

revoke all on function quizbox_league.require_teacher_dashboard_on() from public, anon, authenticated;
revoke all on function public.league_teacher_classes(uuid), public.league_teacher_dashboard_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_teacher_classes(uuid), public.league_teacher_dashboard_for(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
