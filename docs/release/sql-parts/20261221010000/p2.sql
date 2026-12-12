create or replace function public.interschool_series_set_status(p_series uuid, p_status text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare s quizbox_interschool.series; v text := upper(coalesce(p_status, ''));
begin
  s := quizbox_interschool.series_managed(p_series, true);
  if v not in ('ACTIVE', 'PAUSED', 'ENDED') or s.status = 'ENDED' or s.status = v then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  update quizbox_interschool.series set status = v, updated_at = now() where id = s.id;
  perform quizbox_interschool.audit('series_' || lower(v), s.template_competition_id, jsonb_build_object('series', s.id));
  return jsonb_build_object('ok', true, 'status', v);
end $fn$;

-- The caller's series (all series for an administrator) with their weeks and the start of the next one.
create or replace function public.interschool_series_list() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_series();
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'cadence_days', s.cadence_days, 'template_competition_id', s.template_competition_id,
      'next_starts_at', (select max(i.starts_at) from quizbox_interschool.series_instances i where i.series_id = s.id) + s.cadence_days * interval '1 day',
      'weeks', coalesce((select jsonb_agg(jsonb_build_object('competition_id', c.id, 'slug', c.slug, 'title', c.title, 'status', c.status, 'starts_at', i.starts_at) order by i.starts_at)
                           from quizbox_interschool.series_instances i join quizbox_interschool.competitions c on c.id = i.competition_id where i.series_id = s.id), '[]'::jsonb)) order by s.created_at desc)
    from quizbox_interschool.series s where quizbox_interschool.is_admin() or s.owner_user_id = auth.uid()), '[]'::jsonb);
end $fn$;

revoke all on function quizbox_interschool.require_series(), quizbox_interschool.series_managed(uuid, boolean) from public, anon, authenticated;
revoke all on function public.interschool_series_create(text, uuid, integer), public.interschool_series_create_instance(uuid, timestamptz), public.interschool_series_set_status(uuid, text), public.interschool_series_list() from public, anon, authenticated;
grant execute on function public.interschool_series_create(text, uuid, integer), public.interschool_series_create_instance(uuid, timestamptz), public.interschool_series_set_status(uuid, text), public.interschool_series_list() to authenticated;


notify pgrst, 'reload schema';
