-- User guides: a complete, indexed Help for learners, parents, teachers, school leaders, sponsors and (behind a switch, staff only) platform administrators.
--   1. help_articles may now be for the audience 'admin'. Such a guide is shown only when flags.help_admin_guides is on AND the reader is support staff
--      (qb_support_is_staff). Visitors, the public website (service role) and every other signed-in person never receive it, in list, article, related or search.
--   2. New guides. Guides for features that are live are published; guides for features behind a switch are drafts for an administrator to publish with the switch.
--   3. Guides that no longer matched the screens are rewritten, and pictures added, ONLY where nobody has edited the guide (updated_by is null).
-- Pictures are site files under /help-images. Additive and idempotent. Rollback: supabase/rollback/user_guides.sql.


alter table public.help_articles drop constraint if exists help_articles_audiences_check;
alter table public.help_articles add constraint help_articles_audiences_check
  check (cardinality(audiences) >= 1 and audiences <@ array['everyone', 'student', 'teacher', 'school', 'sponsor', 'admin']::text[]);

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.help_admin_guides', 'false', 'Show the platform administrator guides in Help to support staff only.', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.help_admin_guides' and scope_type = 'global');

create or replace function public.qb_help_list(p_audience text default null) returns jsonb language sql stable security definer set search_path = '' as $fn$
  with staff as (select quizbox_core.flag('flags.help_admin_guides') and public.qb_support_is_staff() as sees)
  select coalesce(jsonb_agg(jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'category', a.category, 'audiences', a.audiences, 'views', a.views) order by a.sort_order, a.title), '[]'::jsonb)
    from public.help_articles a, staff s
   where a.state = 'published' and (not ('admin' = any (a.audiences)) or coalesce(s.sees, false))
     and (p_audience is null or p_audience not in ('student', 'teacher', 'school', 'sponsor', 'admin') or 'everyone' = any (a.audiences) or p_audience = any (a.audiences));
$fn$;

create or replace function public.qb_help_get(p_slug text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare a public.help_articles; sees boolean := coalesce(quizbox_core.flag('flags.help_admin_guides') and public.qb_support_is_staff(), false);
begin
  select * into a from public.help_articles where slug = lower(btrim(coalesce(p_slug, ''))) and state = 'published' and (sees or not ('admin' = any (audiences)));
  if a.id is null then return null; end if;
  return jsonb_build_object('article', jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'body', a.body, 'category', a.category, 'audiences', a.audiences, 'updated_at', a.updated_at),
    'related', coalesce((select jsonb_agg(jsonb_build_object('slug', r.slug, 'title', r.title, 'summary', r.summary) order by r.sort_order, r.title)
                           from (select * from public.help_articles x where x.state = 'published' and x.category = a.category and x.id <> a.id
                                    and ('admin' = any (x.audiences)) = ('admin' = any (a.audiences)) order by x.sort_order, x.title limit 4) r), '[]'::jsonb));
end $fn$;

create or replace function public.qb_help_search(p_query text, p_audience text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare q text := btrim(regexp_replace(replace(coalesce(p_query, ''), chr(92), ''), '[%_]', '', 'g')); tsq tsquery;
        sees boolean := coalesce(quizbox_core.flag('flags.help_admin_guides') and public.qb_support_is_staff(), false);
begin
  if length(q) < 2 or length(q) > 100 then return '[]'::jsonb; end if;
  tsq := websearch_to_tsquery('english', q);
  return coalesce((select jsonb_agg(jsonb_build_object('slug', m.slug, 'title', m.title, 'summary', m.summary, 'category', m.category) order by m.score desc, m.title) from (
    select a.slug, a.title, a.summary, a.category,
           (case when a.title ilike '%' || q || '%' then 2 else 0 end) + (case when a.summary ilike '%' || q || '%' then 1 else 0 end) + ts_rank(a.search, tsq) as score
      from public.help_articles a
     where a.state = 'published' and (sees or not ('admin' = any (a.audiences)))
       and (p_audience is null or p_audience not in ('student', 'teacher', 'school', 'sponsor', 'admin') or 'everyone' = any (a.audiences) or p_audience = any (a.audiences))
       and (a.search @@ tsq or a.title ilike '%' || q || '%' or a.summary ilike '%' || q || '%')
     order by 5 desc limit 20) m), '[]'::jsonb);
end $fn$;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-students', 'Help for learners: all your guides', 'Start here. Every guide for learners, in the order you are likely to need them.',
$g$# Help for learners: all your guides

![The learner home page with the menu on the left](/help-images/student-home.webp)

## Start

- [Create your account and sign in](help:create-your-account)
- [Getting started as a learner](help:getting-started-learner)
- [Find your way around QuizBox](help:find-your-way-around)
- [Add your subjects](help:add-your-subjects)
- [Your account and profile](help:your-account-and-profile)

## Learn and practise

- [Start a practice session](help:practice-session)
- [Your learning plan](help:student-learning-plan)
- [Your results and progress](help:results-and-progress)

## Classes, school work and family

- [Join a class with a class code](help:join-a-class)
- [Do an assignment from your teacher](help:do-an-assignment)
- [Your work from school and family](help:your-work-from-school-and-family)
- [Open your family link](help:child-workspace-link)

## Challenges and competitions

- [Join a challenge or a competition](help:join-challenge-or-competition)
- [Read the material before you play](help:read-the-material)
- [Create a challenge](help:create-a-challenge)
- [Create a competition with rounds](help:create-a-competition)
- [Share your challenge or competition](help:share-challenge-or-competition)
- [Unfinished work and saved drafts](help:unfinished-work)

## Money, safety and help

- [Subscribe, Coins and paying](help:subscribe-and-coins)
- [Ask for a refund or a duplicate charge](help:ask-for-a-refund)
- [Staying safe and keeping your information private](help:staying-safe-and-private)
- [Reset a forgotten password](help:reset-password)
- [Notifications and reminders](help:notifications)
- [Send a support request](help:contact-support)

## Features that are not open to everyone yet

Inter-school competitions, the Academic League, mock exams and the Marketplace appear in your menu only when QuizBox has switched them on. Their guides are published at the same time.$g$,
'getting-started', array['student']::text[], 1, 'published', now()) on conflict (slug) do nothing;
