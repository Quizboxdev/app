-- Rollback for 20261220010000_user_guides.sql. Restores the earlier Help functions and audience rule and removes the switch and the staff-only guides.
-- The other new guides and the corrected wording stay: they are ordinary guides, and an administrator can switch any of them back to draft in Admin > Help guides.
-- Export first if you edited a staff guide: select slug, title, body from public.help_articles where 'admin' = any (audiences);
begin;
create or replace function public.qb_help_list(p_audience text default null) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'category', a.category, 'audiences', a.audiences, 'views', a.views) order by a.sort_order, a.title), '[]'::jsonb)
    from public.help_articles a
   where a.state = 'published' and (p_audience is null or p_audience not in ('student', 'teacher', 'school', 'sponsor') or 'everyone' = any (a.audiences) or p_audience = any (a.audiences));
$fn$;

create or replace function public.qb_help_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare a public.help_articles;
begin
  select * into a from public.help_articles where slug = lower(btrim(coalesce(p_slug, ''))) and state = 'published';
  if a.id is null then return null; end if;
  return jsonb_build_object('article', jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'body', a.body, 'category', a.category, 'audiences', a.audiences, 'updated_at', a.updated_at),
    'related', coalesce((select jsonb_agg(jsonb_build_object('slug', r.slug, 'title', r.title, 'summary', r.summary) order by r.sort_order, r.title)
                           from (select * from public.help_articles x where x.state = 'published' and x.category = a.category and x.id <> a.id order by x.sort_order, x.title limit 4) r), '[]'::jsonb));
end $fn$;

-- Search: matches words in the title, summary and steps (stemmed, so "sharing" finds "share"), and also any part of a title or summary so a half-typed word still finds something.
create or replace function public.qb_help_search(p_query text, p_audience text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare q text := btrim(regexp_replace(replace(coalesce(p_query, ''), chr(92), ''), '[%_]', '', 'g')); tsq tsquery;
begin
  if length(q) < 2 or length(q) > 100 then return '[]'::jsonb; end if;
  tsq := websearch_to_tsquery('english', q);
  return coalesce((select jsonb_agg(jsonb_build_object('slug', m.slug, 'title', m.title, 'summary', m.summary, 'category', m.category) order by m.score desc, m.title) from (
    select a.slug, a.title, a.summary, a.category,
           (case when a.title ilike '%' || q || '%' then 2 else 0 end) + (case when a.summary ilike '%' || q || '%' then 1 else 0 end) + ts_rank(a.search, tsq) as score
      from public.help_articles a
     where a.state = 'published' and (p_audience is null or p_audience not in ('student', 'teacher', 'school', 'sponsor') or 'everyone' = any (a.audiences) or p_audience = any (a.audiences))
       and (a.search @@ tsq or a.title ilike '%' || q || '%' or a.summary ilike '%' || q || '%')
     order by 5 desc limit 20) m), '[]'::jsonb);
end $fn$;

delete from public.help_articles where 'admin' = any (audiences);
alter table public.help_articles drop constraint if exists help_articles_audiences_check;
alter table public.help_articles add constraint help_articles_audiences_check
  check (cardinality(audiences) >= 1 and audiences <@ array['everyone', 'student', 'teacher', 'school', 'sponsor']::text[]);
delete from public.platform_settings where key = 'flags.help_admin_guides' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
