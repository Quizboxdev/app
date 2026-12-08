-- Challenges admin overview: return the fields needed for a professional
-- activity table while keeping the existing admin-only boundary.
begin;

create or replace function public.challenge_admin_overview() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not public.qb_challenge_admin() then raise exception 'NOT_AUTHORIZED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'campaigns', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select status, count(*) as n from public.challenge_campaigns group by status) s),
    'attempts_30d', (select count(*) from public.challenge_attempts where started_at > now() - interval '30 days'),
    'players_30d', (select count(distinct user_id) from public.challenge_attempts where started_at > now() - interval '30 days'),
    'awards_pending', (select count(*) from public.challenge_awards where status in ('PENDING','CONTACTED')),
    'top', (select coalesce(jsonb_agg(row_to_json(t) order by t.players desc, t.started_at desc nulls last, t.title), '[]'::jsonb) from (
        select c.slug, c.title, c.status,
               case when public.qb_challenge_live(c) then 'OPEN' else 'CLOSED' end as availability,
               coalesce(nullif(btrim(p.full_name), ''), 'Unknown creator') as created_by,
               coalesce(c.starts_at, c.published_at, c.created_at) as started_at,
               count(distinct a.user_id) as players
          from public.challenge_campaigns c
          left join public.profiles p on p.id = c.owner_id
          left join public.challenge_attempts a on a.campaign_id = c.id
         group by c.id, p.full_name
         order by players desc, started_at desc nulls last, c.title
         limit 10
    ) t));
end $fn$;

revoke all on function public.challenge_admin_overview() from public, anon, authenticated;
grant execute on function public.challenge_admin_overview() to authenticated;

commit;
notify pgrst, 'reload schema';
