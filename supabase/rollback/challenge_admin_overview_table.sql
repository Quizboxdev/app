begin;

create or replace function public.challenge_admin_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not public.qb_challenge_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'campaigns', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select status, count(*) as n from public.challenge_campaigns group by status) s),
    'attempts_30d', (select count(*) from public.challenge_attempts where started_at > now() - interval '30 days'),
    'players_30d', (select count(distinct user_id) from public.challenge_attempts where started_at > now() - interval '30 days'),
    'awards_pending', (select count(*) from public.challenge_awards where status in ('PENDING','CONTACTED')),
    'top', (select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) from (
        select c.slug, c.title, c.status, count(distinct a.user_id) as players from public.challenge_campaigns c left join public.challenge_attempts a on a.campaign_id = c.id
         group by c.id order by players desc, c.created_at desc limit 10) t));
end $fn$;

revoke all on function public.challenge_admin_overview() from public, anon, authenticated;
grant execute on function public.challenge_admin_overview() to authenticated;

commit;
