-- User guides: a complete, indexed Help for learners, parents, teachers, school leaders, sponsors and (behind a switch, staff only) platform administrators.
--   1. help_articles may now be for the audience 'admin'. Such a guide is shown only when flags.help_admin_guides is on AND the reader is support staff
--      (qb_support_is_staff). Visitors, the public website (service role) and every other signed-in person never receive it, in list, article, related or search.
--   2. New guides. Guides for features that are live are published; guides for features behind a switch are drafts for an administrator to publish with the switch.
--   3. Guides that no longer matched the screens are rewritten, and pictures added, ONLY where nobody has edited the guide (updated_by is null).
-- Pictures are site files under /help-images. Additive and idempotent. Rollback: supabase/rollback/user_guides.sql.
begin;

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

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-parents', 'Help for parents and guardians: all your guides', 'Start here. Set up your account, connect your child, set practice and follow progress.',
$g$# Help for parents and guardians: all your guides

## Set up

1. [Create your account](help:create-your-account) and choose **Parent or guardian**.
2. Open **Family workspace** and [add your child](help:add-a-child), or [link their existing account](help:link-an-existing-student).
3. [Give them work](help:give-work-to-children) and follow it in the Family workspace.

## About the Parent view

Your menu may show **Parent view**, with a learning summary and **Schedule learning**. A guardian link requested there cannot be confirmed in the app yet, so a child will not appear from that request. Use the Family workspace.

## The Family workspace

The Family workspace is shown only when it is open for your account.

- [Create your family workspace](help:parents-and-family-workspace)
- [Open your family workspace](help:family-workspace-start)
- [Add a child](help:add-a-child)
- [Link an existing student](help:link-an-existing-student)
- [Give work to your children](help:give-work-to-children)
- [Give a question set to your children](help:family-question-library)
- [Invite your children to a challenge](help:family-challenges)
- [Buy Coins and subscriptions for your children](help:pay-for-children)

## Money, safety and help

- [Ask for a refund or a duplicate charge](help:ask-for-a-refund)
- [Staying safe and keeping your information private](help:staying-safe-and-private)
- [Your account and profile](help:your-account-and-profile)
- [Reset a forgotten password](help:reset-password)
- [Send a support request](help:contact-support)$g$,
'getting-started', array['sponsor']::text[], 1, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-teachers', 'Help for teachers: all your guides', 'Start here. Classes, learners, assignments, results, your question banks and more.',
$g$# Help for teachers: all your guides

![The teacher dashboard](/help-images/teacher-home.webp)

## Set up in five steps

1. [Create your account](help:create-your-account) and choose **Teacher**.
2. [Create a class and send the class code](help:create-a-class).
3. [Add young learners (under 13)](help:add-young-learners) if your class has them.
4. [Create an assignment](help:create-an-assignment).
5. [Read the gradebook](help:gradebook-and-submissions).

## Teaching

- [Getting started as a teacher](help:getting-started-teacher)
- [Use your teacher dashboard](help:teacher-dashboard)
- [Assign by topic](help:assign-by-topic)
- [Schedule classwork](help:schedule-classwork)
- [Browse the question bank](help:teacher-question-banks)
- [Try the questions yourself](help:practice-session)
- [Results and progress](help:results-and-progress)
- [Review questions as a subject expert](help:review-questions)

## Challenges, competitions and sharing

- [Create a challenge](help:create-a-challenge)
- [Create a competition with rounds](help:create-a-competition)
- [Share your challenge or competition](help:share-challenge-or-competition)
- [Join a challenge or a competition](help:join-challenge-or-competition)

## Your own family

- [Open your family workspace](help:family-workspace-start), when it is open for your account.

## Account and help

- [Your account and profile](help:your-account-and-profile)
- [Unfinished work and saved drafts](help:unfinished-work)
- [Send a support request](help:contact-support)

## Features that are not open to everyone yet

Mock exams, repeat assignments, inter-school competitions, the Academic League and selling question sets appear only when QuizBox has switched them on. Their guides are published at the same time.$g$,
'getting-started', array['teacher']::text[], 1, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-schools', 'Help for school leaders: all your guides', 'Start here. Get your School workspace, then manage classes, teachers, learners and results.',
$g$# Help for school leaders: all your guides

## Set up

1. [Getting started for schools](help:getting-started-school), including how you get the School workspace.
2. Ask your teachers to [create their classes](help:create-a-class).
3. Ask teachers to [add young learners](help:add-young-learners) where children are under 13.

## Run the school

- [Manage classes, teachers and learners](help:school-classes-and-learners)
- [Read your school's performance](help:school-performance)

## Challenges

- [Create a challenge](help:create-a-challenge)
- [Create a competition with rounds](help:create-a-competition)

## Help

- [Staying safe and keeping your information private](help:staying-safe-and-private)
- [Send a support request](help:contact-support)

## Features that are not open to everyone yet

Inter-school competitions and the Academic League appear only when QuizBox has switched them on. Their guides are published at the same time.$g$,
'getting-started', array['school']::text[], 1, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-sponsors', 'Help for sponsors: all your guides', 'Start here. Get verified, run a sponsored quiz and see who took part.',
$g$# Help for sponsors: all your guides

## Set up

1. [Create your account](help:create-your-account) and choose **Sponsor or organization**.
2. [Your sponsor account and verification](help:sponsor-account-and-verification).
3. [Run a sponsored challenge or competition](help:sponsor-a-challenge).

## Run and share your quiz

- [Your sponsor dashboard](help:sponsor-dashboard)
- [Create a challenge](help:create-a-challenge)
- [Create a competition with rounds](help:create-a-competition)
- [Share your challenge or competition](help:share-challenge-or-competition)
- [Review questions as a subject expert](help:review-questions)

## Supporting students

- [Link an existing student](help:link-an-existing-student)
- [Buy Coins and subscriptions](help:pay-for-children)

## Help

- [Your account and profile](help:your-account-and-profile)
- [Ask for a refund or a duplicate charge](help:ask-for-a-refund)
- [Send a support request](help:contact-support)

## Features that are not open to everyone yet

Inter-school sponsorship, mock exams and adding paid player places appear only when QuizBox has switched them on. Their guides are published at the same time.$g$,
'getting-started', array['sponsor']::text[], 2, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('create-your-account', 'Create your account and sign in', 'Sign up, confirm your email, finish setting up your account and sign in next time.',
$g$# Create your account and sign in

![The create account form](/help-images/create-account.webp)

## Sign up

1. Go to www.quizbox.io and choose to create an account.
2. Fill in your **Full name** and your **Country**. The country decides which curriculum you see.
3. Under **I am a**, choose **Student**, **Teacher**, **Parent or guardian** or **Sponsor or organization**.
4. Enter your **Email** and a **Password** of at least 6 characters. **Suggest a password for me** makes one for you.
5. Create the account. If you are asked to confirm your email, open the message from QuizBox and follow the link.

## Finish setting up

The first time you sign in, QuizBox asks a few more questions.

- **Students** choose their education level and class.
- **Teachers** choose the subjects they teach and their school. The school is required. You can also apply to review questions; that needs approval.
- **Parents and guardians** enter a contact email and, if they wish, a phone number.
- **Sponsors and organizations** say who is signing up: an organization, an individual sponsor, or an alumni or old students' association, then give the name and contact details.

## Sign in next time

![The sign-in page](/help-images/sign-in.webp)

1. Open the sign-in page.
2. Enter your **Email or username** and your password. Children whose teacher or parent made the account use a username.
3. Forgot it? See [reset a forgotten password](help:reset-password).

## Children under 13

Children under 13 do not sign up by themselves. A [teacher](help:add-young-learners) or a [parent](help:add-a-child) makes the account.$g$,
'getting-started', array['everyone']::text[], 3, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('your-account-and-profile', 'Your account and profile', 'See your details, change your class, school or subjects, change country and turn on notifications.',
$g$# Your account and profile

Open **Account**. It is in the menu under **Me** for learners, and at the top of the page for everyone.

## What you see

- **Identity**: your name, email and role.
- **Market**: the country whose curriculum you use.
- Your **Student Profile** or **Teaching Profile**, if you have one.

## Learners: change your class level, school or subjects

1. Under your profile, press **Edit profile**.
2. Read the message. You can make **two such changes in six months**; the page shows how many you have left.
3. Change the class level, school or subjects and press **Save changes**.

Closing the box without saving does not use a change. Your results and the classes you joined stay as they are. If a teacher or guardian manages your account, they change these details for you.

## Teachers: change your details

When profile editing is open, **Edit profile** lets you change your name, school, subjects and the grades you teach. If your school's administrator set your school, you cannot change it here.

## Change country

1. Under **Change country**, choose the new country and say why.
2. Press **Request change**.

QuizBox reviews the request. Your curriculum stays the same until then.

## Notifications on this device

Under **Notifications on this device**, press **Turn on** to be told on this phone or computer when an assignment is due or a result is ready. See [notifications](help:notifications).$g$,
'account', array['everyone']::text[], 59, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('student-learning-plan', 'Your learning plan', 'Set a daily study goal and see the work your teacher or parent scheduled for each day.',
$g$# Your learning plan

**My Learning Plan** in the menu shows work that has been scheduled for particular days, usually by your teacher.

## Set a daily goal

1. Open **My Learning Plan**.
2. Under **Daily study goal**, type a number of minutes from 5 to 180.
3. Press **Save goal**.

## Do the work

- **Today** shows what is for today. Press **Start**, or **Continue** if you began it.
- **Upcoming** shows work for later days. It says when it opens.
- **History** shows what you finished. Press **View results**.

Each item shows who gave it, how many questions it has and when it is due. If a target score was set, you see it, and whether you reached it. A reward promised by a parent is shown with its state; QuizBox records the promise, and the parent gives the reward.

If there is nothing for today, [practise a subject](help:practice-session).$g$,
'assignments', array['student']::text[], 34, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('parent-learning-summary', 'The parent learning summary', 'Ask for a guardian link, then see your child''s work, scores, study time and rewards, and download them.',
$g$# The parent learning summary

![The parent learning summary](/help-images/parent-summary.webp)

The learning summary is the **Parent view** in the menu of a parent or sponsor account.

## Link your child

1. Open **Parent view**.
2. Under **Link your child to get started**, type your **Child's email**, the one they sign in with on QuizBox.
3. Press **Request guardian link**.

Your child's information appears once the link is verified. A child who signs in with a username has no email address; for them, use the [Family workspace](help:parents-and-family-workspace).

## Read the summary

Choose the child and the **Time period**: today, this week, the last 7 days, this month or your own dates.

- **Assignments done**: finished work compared with the work that has fallen due.
- **First-try average**: how your child did on the first attempt. This is QuizBox practice, not an official school grade.
- **Active study time** and days studied.
- **Today's learning**, **What to do next** and a **Subject report** with topics.
- **Rewards** you promised, and whether you have given them.

You can set a **Daily study goal (minutes)** for your child.

## Download

- **Export summary** saves the chosen child's figures as a spreadsheet file (CSV).
- **Export all children** compares them side by side.

Next: [set practice for your child](help:schedule-learning-for-your-child).$g$,
'account', array['sponsor']::text[], 56, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('schedule-learning-for-your-child', 'Set practice for your child', 'Plan short practice for chosen days, add a target and a promised reward, then mark rewards as given.',
$g$# Set practice for your child

You need a [verified guardian link](help:parent-learning-summary) first.

## Plan a day

1. Open **Parent view**, then press **Schedule learning**.
2. Choose your child and the day: today, tomorrow or a date you pick.
3. Choose a subject and how many questions, or choose one of the **Ready-made packages**.
4. Set a **Minimum score** if you want a target.
5. Choose a reward type: **Target only (no reward)**, **Cash promise (GHS)** or **Gift or privilege**.
6. Under **More options**, you can choose a topic, a difficulty and repeat days.
7. Press **Add to plan**. Add more subjects if you like.
8. Press **Schedule assignments**.

Your child sees the work in [their learning plan](help:student-learning-plan).

## Rewards are your promise

QuizBox records the promise and tells you when the target is met. It does not move any money. When you have given the reward, open **Parent view** and press **Mark as given**.

## Change the plan

Under **Scheduled assignments** you can **Pause**, **Resume** or **Cancel** an item.

If a subject shows no questions for your child's class, questions for that class are still being prepared.$g$,
'assignments', array['sponsor']::text[], 62, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('teacher-dashboard', 'Use your teacher dashboard', 'See what needs you, how each class is doing, and set remedial practice for weak areas.',
$g$# Use your teacher dashboard

![The teacher dashboard](/help-images/teacher-home.webp)

Your **Dashboard** opens when you sign in.

## What is on it

- **Needs your attention**: due dates, low completion and weak topics.
- **Class performance**: averages once learners finish work.
- **Assignments**: what is active, scheduled, draft or closed.
- **Recent grades** and **Subjects you teach**, each with **Assign**.

## Set remedial practice

1. Find the **Weak Indicators** section: the curriculum points learners are finding hard.
2. Open one and select the learners it affects.
3. Press **Create remedial practice**.
4. Give it a title and instructions, and choose the number of questions and the time limit.
5. Press **Publish Remedial Practice**.

The questions are chosen from approved easy and medium questions for that point, in practice mode.$g$,
'classes', array['teacher']::text[], 41, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('schedule-classwork', 'Schedule classwork', 'Set quick work for a whole class, a group or one learner on a chosen day, with a target score.',
$g$# Schedule classwork

**Schedule classwork** is the quickest way to set work for a particular day.

## Steps

1. Open **Schedule classwork** in the menu.
2. Choose the **Class**.
3. Under **Who is this for?**, choose the whole class, selected students or one student.
4. Pick the **Assignment date** on the calendar.
5. Choose the **Subject** and the number of questions.
6. If you wish, set a **Target score** and a recognition badge or certificate. This recognition is not money.
7. Press **Publish**.

Learners see the work in [their learning plan](help:student-learning-plan).

## Follow it up

**Class scheduled results** shows who finished, who was on time and who met the target. **Needs follow-up** lists overdue work first, then the lowest scores, with a button to schedule revision.

Export the results as CSV or Excel, or press **Print / PDF**.

Pressing publish twice does not make a duplicate.$g$,
'assignments', array['teacher']::text[], 38, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('gradebook-and-submissions', 'Read the gradebook and a learner''s answers', 'Filter results by class or assignment and open one submission to see where help is needed.',
$g$# Read the gradebook and a learner's answers

## Open the gradebook

1. Open **Gradebook** in the menu.
2. Use **Filter class** and **Filter assignment** to narrow the list.

Each line shows the student, score, percentage, status, proficiency and when it was graded.

## Look at one learner's work

Press **View** on a line. You see the answers and **Indicator evidence**: which curriculum points were correct and which need support.

## What next

- [Set remedial practice](help:teacher-dashboard) for the weak points.
- [Create another assignment](help:create-an-assignment).

You see only learners in your own classes.$g$,
'assignments', array['teacher']::text[], 61, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('teacher-question-banks', 'Browse the question bank', 'Look through questions by grade, subject, topic and difficulty before you set work.',
$g$# Browse the question bank

1. Open **Question Banks** in the menu.
2. Choose the curriculum, grade and subject.
3. Filter by text, question type, status or difficulty.

The list is for reading. To use questions, [create an assignment](help:create-an-assignment) or [assign by topic](help:assign-by-topic). To try questions as a learner would, open **Practise questions**.

If the page says there is no curriculum, the curriculum for your country has not been published yet. [Ask us](help:contact-support).$g$,
'practise', array['teacher']::text[], 25, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('review-questions', 'Review questions as a subject expert', 'Apply to be a reviewer, pick questions from the pool, decide on them and follow your earnings.',
$g$# Review questions as a subject expert

Experienced teachers check questions before learners see them.

## Apply

1. When you sign up as a teacher, tick the box to apply, or find the card **Become a QuizBox reviewer** on your teacher dashboard and press **Apply**.
2. List the subjects you can review (up to 6), the levels you teach, your qualifications and your years of experience.
3. Press **Submit application**. You get a notification when there is a decision.

## Review

After approval, **SME Reviews** appears in your menu.

1. In the **Review pool**, see the questions waiting in your subjects and the fee for each.
2. Choose how many to **Pick**. They become yours alone.
3. Open a question. Check the facts, the answer, the explanation and the curriculum match.
4. Write review notes, tick the confirmation and choose **Approve**, **Needs Revision** or **Reject**.

Questions you do not finish go back to the pool after the time shown and are not paid.

## Your record and pay

Your workspace shows reviews completed, decisions, how often senior review changed them, and your earnings. Assigning a question does not earn money; a completed eligible review does. **Reviewer Policy** explains how reviewers are chosen, paced and paid.$g$,
'practise', array['teacher', 'sponsor']::text[], 26, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('school-classes-and-learners', 'Manage classes, teachers and learners', 'Reassign a class to another teacher, move learners, archive a class and find anyone in your school.',
$g$# Manage classes, teachers and learners

![The school overview](/help-images/school-overview.webp)

Open the **School** workspace.

## Classes

1. Open **Classes** and search by class or teacher, or filter by grade and status.
2. **Reassign teacher** gives a class to another teacher.
3. Open the class's learners to **Transfer** a learner to another class.
4. **Archive** closes a class. Results and history are kept.

## Teachers

**Teachers** lists your teaching staff with their classes and enrolments.

## Learners

**Learners** lists learners by name, class and grade, with the date they joined. Search or filter by class.

## How people get into your school

- A teacher chooses the school when signing up, and creates classes.
- Learners join a class with its [class code](help:join-a-class).
- Young learners are [added by their teacher](help:add-young-learners).$g$,
'classes', array['school']::text[], 42, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('school-performance', 'Read your school''s performance', 'Results by grade, class and subject, and what the Needs attention list tells you.',
$g$# Read your school's performance

## Overview

**Overview** shows learners, teachers and classes, average performance (the latest result for each learner), assignment completion and a **Needs attention** list: low results, classes without a teacher, empty classes and idle teachers.

## Performance

**Performance** breaks results down by grade, class and subject, with weak areas.

- Groups with only a few assessed learners are marked as **early evidence**. Treat them with care.
- A weak area appears once it has at least 5 responses.

If the page says results are not available yet, school-level results are not enabled for your account; you still see enrolment by class. [Ask us](help:contact-support).$g$,
'classes', array['school']::text[], 43, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('sponsor-account-and-verification', 'Your sponsor account and verification', 'Create a sponsor account, what verification is for, and what you can do before and after it.',
$g$# Your sponsor account and verification

## Create the account

1. [Create your account](help:create-your-account) and choose **Sponsor or organization**.
2. Say who is signing up: an organization, yourself as an individual sponsor, or an alumni or old students' association.
3. Give the name, the contact person and the contact email.

## Verification

QuizBox checks who is behind each sponsor before the sponsor's name is placed next to work for children. Staff verify what they can confirm outside QuizBox, such as a registration, a website or a person they can telephone. If we decline, you are told why.

Your dashboard shows your verification state. To ask about it, use the sponsor enquiry on the [contact page](/contact) or [send a support request](help:contact-support).

## What you can do now

You can already [run a challenge or a competition](help:sponsor-a-challenge) and share the link. For a sponsored competition that we set up with you, contact the QuizBox team.$g$,
'getting-started', array['sponsor']::text[], 14, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('sponsor-dashboard', 'Your sponsor dashboard', 'What the figures mean: sponsorships, registrations, completion, scores and reach.',
$g$# Your sponsor dashboard

The **Dashboard** reports on competitions that QuizBox has linked to your organization.

- **Active sponsorships** and the total committed.
- **Registrations** and the **drop-off rate**.
- **Participation funnel**: registered, started, completed.
- **Score distribution** and **Question performance**.
- **Reach by market and institution**.

Until a sponsorship is linked, the sections are empty. Quizzes you create yourself have their own **Results** tab in **Challenges**.

A fuller sponsor workspace, for choosing content and oversight of a sponsored competition, is being prepared and is not open yet.$g$,
'challenges', array['sponsor']::text[], 205, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('repeat-assignments', 'Repeat an assignment every week', 'Send a fresh copy of a test to your class each week, then pause or stop it when you like.',
$g$# Repeat an assignment every week

## Set it up

1. Start [Assign by topic](help:assign-by-topic) and choose **Every learner in the class**.
2. Under **Repeat**, tick **Send a fresh copy of this to the class every week**.
3. Choose the day, the time (Ghana time) and how long learners have to finish.
4. Publish. The first copy goes out now; the first repeat is the next chosen day at least a day away.

Each repeat draws fresh questions from the same subjects and topics. If a week cannot be sent, for example because a topic runs short, it is skipped and you are told.

## Manage it

Open **Repeating assignments** to **Pause**, **Resume** or **Stop**. Copies already sent stay with the class.$g$,
'assignments', array['teacher']::text[], 39, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('build-a-mock-exam', 'Build a mock exam', 'Build an exam from several years round by round, publish it, give it to a class and read the results.',
$g$# Build a mock exam

## 1. The details

1. Open **Mock exams** and press **New mock exam**.
2. Enter the name, purpose, curriculum, the **target year**, the number of questions, the time allowed and the attempts.
3. Press **Create exam and add rounds**.

## 2. The rounds

A round takes questions from one topic of one year. Rounds may use the target year and earlier years of the same stage.

1. Choose the year, subject, topic and number of questions, then **Add round**.
2. For each round, **Choose automatically** or **Choose by hand**.
3. Continue until the exam reaches its size. A round marked **Short** has too few approved questions: ask for fewer, or change the topic or year.

## 3. Review and publish

Read the **Readiness** box and press **Publish**. A published version never changes. You can edit and publish the next version.

## 4. Give it to a class

Under **Share**, choose a class at the right stage, set when it opens and closes, and press **Assign to this class**. Learners find it in their assignments.

## 5. Results

The **Results** step shows completion, scores, question-by-question results and each learner's answers. **Download CSV** or **Download Excel**. The file holds learners' names: keep it safe.$g$,
'assignments', array['teacher', 'sponsor']::text[], 45, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('share-a-mock-exam', 'Share or sell a mock exam', 'Give a mock exam to your family, share it by a paid link, or sell it on the Marketplace.',
$g$# Share or sell a mock exam

Publish the exam first. See [build a mock exam](help:build-a-mock-exam).

## Give it to your family

Under **Share**, choose your children and press **Give**. It is free. Each child finds a private copy under **My mock exams** for 90 days. You can **Take back** an exam.

## Share it by link

For a group outside your family. Each person signs in with a learner account and takes one place.

1. Choose how many places and when the link closes.
2. Pay from your Coins, 1 Coin for each place (1 Coin is GHS 1). Places not used are not refunded.
3. Copy the link and send it.

You see results as Joiner 1, 2, 3 without names.

## Sell it

1. Set up your [seller account](help:sell-question-sets).
2. Under **Share**, switch on selling, set a price from GHS 5 to GHS 200 and write what buyers read.
3. **Prepare the listing**, then **Send for review**.

You receive 60% of each sale. You see buyers as Buyer 1, 2 without names.$g$,
'assignments', array['teacher', 'sponsor']::text[], 46, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('interschool-for-learners', 'Take part in an inter-school competition', 'Register or be entered by your school, sit each round once, and see results and certificates.',
$g$# Take part in an inter-school competition

## Get in

- Your school may enter you. You then see the competition under **Inter-school** in your menu.
- Where learners may register, open the competition or the link your school shared, choose your division and school, read the rules, tick the box and register. Your school may need to confirm your place. If all places are taken you join a waiting list.

Accounts managed by a teacher or parent cannot register themselves.

## Sit a round

1. Open **Inter-school** and press **Start** when the round is open.
2. **You can take a round once.** The timer starts when you press **Start the round** and cannot be paused.
3. Answers are saved as you go. If your connection drops, they are kept on your device and sent when you reconnect.
4. Press **Submit**.

## Results

Results appear when the round is finalised. If something is wrong with your result, press **Dispute** and explain. Certificates appear under **Certificates** after the final results, when certificates are switched on.$g$,
'challenges', array['student']::text[], 81, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('interschool-for-schools', 'Enter your school in an inter-school competition', 'Accept an invitation, build the roster, confirm learners and follow the results.',
$g$# Enter your school in an inter-school competition

You need to be recorded as staff of a verified school.

## Join

1. Open **Inter-school**.
2. For an invitation, press **Accept**. For an open competition, press **Join**.

## Build the roster

1. Open **Roster**.
2. Choose the division, **Find learners** and enter them. Learners must be in your school or classes, at the right class level.
3. **Confirm** or **Reject** learners who registered themselves, after checking they are yours.
4. You may **Replace** or **Withdraw** a learner until the roster is locked.
5. **Lock the roster** when it is final. No changes are possible afterwards.

## Follow the competition

Results are published when each round is finalised. You can download them as CSV and dispute a result.$g$,
'challenges', array['teacher', 'school']::text[], 82, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('organise-interschool', 'Organise or sponsor an inter-school competition', 'Set up divisions and rounds, publish, invite schools, run fixtures, and handle funding and certificates.',
$g$# Organise or sponsor an inter-school competition

You must be staff of a verified school or a [verified sponsor](help:sponsor-account-and-verification).

## Set it up

1. Open **Inter-school**, choose **Organise** and press **New competition**.
2. **Details**: title, who takes part (invited or open), school teams or individuals, who registers learners, capacity, dates, scoring, rules and prizes.
3. **Levels and rounds**: add divisions, then each round with its format (everyone together, round robin, group or knockout), times, subjects, topics and who goes through.
4. **Preview and publish**: fix anything in **Readiness**. Publishing freezes the question papers and the rules.

An invited competition run by a school can be published straight away. Open, sponsored, regional and national ones are checked by QuizBox first.

## Run it

- **Schools**: invite verified schools and watch places.
- **Fixtures and results**: generate fixtures, finalise rounds, announce qualifiers, correct a score with a reason, and decide disputes.
- **Campaign**: the public page, links, QR code, flyer and WhatsApp message, when public pages are switched on.
- **Certificates**: issue them when every round is final and no dispute is open.

## Sponsorship and payment

When sponsorship is switched on, the fee is the expected number of participants times the QuizBox rate. Request a quotation, **Accept** it to create the invoice, then **Pay online** or send us the payment reference. Registration cannot open until the places are funded. Unused places are not refunded automatically.$g$,
'challenges', array['teacher', 'school', 'sponsor']::text[], 83, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('league-for-learners', 'The Academic League for learners', 'Q-Badges, your trophy cabinet, your passport and insights, and how to ask for a review.',
$g$# The Academic League for learners

The League follows how well you understand your subjects, term by term. Each part below appears only when it is switched on.

## Q-Badges

The Q in the middle of a badge shows where you competed: Bronze for your class, Silver for your school, Gold for a region or a subject, Diamond for the whole country. The coloured ring shows your rank: red for ranks 31 to 40, then yellow, green and blue; all four colours mean ranks 1 to 10.

A badge is issued only after a term ends and the ranking is checked. It cannot be bought.

## Your pages

- **My insights**: mastery, subjects and what to work on next.
- **My trophy cabinet**: every badge, with certificates and sharing where open.
- **My academic passport**: levels and schools over time.
- **Hall of Fame**: the top holders of finished terms. A learner under age appears only with consent, by initials.

## Share a badge

A guardian, or an adult learner, can share one badge. Anyone with the link can check it without signing in. The check never shows a name.

## Ask for a review

Open **Ask for a review**, choose the result or badge and say what you think is wrong. You receive an answer there.$g$,
'practise', array['student']::text[], 171, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('league-for-parents', 'The Academic League for parents and guardians', 'Read your child''s League insights, badges and passport, share a badge or ask for a review.',
$g$# The Academic League for parents and guardians

You see only a learner linked to you as a confirmed guardian, with permission to see their progress.

## In the Parent view

- **Learner insights**: accuracy, questions answered, active days and mastery by subject. A figure is official only when there is enough independent work.
- **Trophy cabinet** and **Academic passport**.
- **Ask for a review** of a result or badge.

## Reading a badge fairly

Read the rank with the size of the group: 9th out of 12 is not the same as 9th out of 20,000. A child with no badge yet is not behind; rankings need enough confirmed results.

## Sharing

You can share one badge with a link, and stop sharing at any time. The check never shows a name.$g$,
'account', array['sponsor']::text[], 63, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('league-for-teachers-and-schools', 'The Academic League for teachers and schools', 'Keep the League roster correct and read class and school totals without seeing learners'' answers.',
$g$# The Academic League for teachers and schools

Each part appears only when it is switched on, and only for a verified school.

## The roster

1. Open **Academic League roster**.
2. Search or filter learners.
3. Tick learners and choose to enrol, promote, transfer or end an enrolment.
4. Check the list, tick the confirmation and apply. Every change is kept as history.

## Insights

- **Teachers** see totals for the classes assigned to them.
- **School leaders** see totals by class and level.

These pages show counts and accuracy only. They never show learners' answers or public rankings.$g$,
'classes', array['teacher', 'school']::text[], 44, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('refer-and-earn', 'Refer and earn', 'Apply as an affiliate, share your link and understand when a commission is paid.',
$g$# Refer and earn

Only adults aged 18 or over can be affiliates. It costs nothing to join.

## Apply

1. Open www.quizbox.io/affiliate while signed in.
2. Give your name and phone number, read the terms, tick both boxes and press **Apply**.
3. Add where we pay you: mobile money or a bank account in your own name.

QuizBox checks every application.

## Earn

- Share your link. A person who opens it and signs up counts as yours for 30 days.
- You earn only on that person's **first paid subscription**.
- A commission is held for a checking period. If the payment is refunded, it is taken back.
- The page shows your rate, the smallest payout and your commissions.$g$,
'payments', array['everyone']::text[], 155, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('help-for-administrators', 'Help for platform administrators: all your guides', 'Start here. Set up the platform in order, then run content, money, people and competitions.',
$g$# Help for platform administrators: all your guides

These guides are visible to QuizBox staff only. Which pages you see in the menu depends on your staff duties.

![The administrator dashboard](/help-images/admin-dashboard.webp)

## Set up the platform

1. [First setup: the order to do things](help:admin-first-setup)
2. [Markets and curriculum](help:admin-markets-and-curriculum)
3. [Load, review and approve questions](help:admin-load-and-approve-questions)
4. [Feature switches](help:admin-feature-switches)
5. [Subscriptions, prices and online payment](help:admin-access-prices-payments)

## Run it

- [Staff access and accounts](help:admin-staff-and-accounts)
- [Schools, families, sponsors and young learners](help:admin-schools-families-sponsors)
- [Reviewers, workload and reviewer pay](help:admin-reviewers-and-pay)
- [Refunds, payment checks, payouts and affiliates](help:admin-refunds-payouts-affiliates)
- [Support, enquiries, help guides and public content](help:admin-support-and-content)
- [Challenges, competitions, marketplace and partners](help:admin-competitions-marketplace-partners)
- [The Academic League](help:admin-academic-league)$g$,
'getting-started', array['admin']::text[], 1, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-first-setup', 'First setup: the order to do things', 'A checklist for opening a new country or a fresh system, so nothing is switched on before it can work.',
$g$# First setup: the order to do things

Work down this list. Each line links to the guide with the steps.

## Before anyone signs up

1. Publish the **Policies** (terms, privacy, refunds, cookies) and fill in the company details. See [support and public content](help:admin-support-and-content).
2. Set up the market and its curriculum. See [markets and curriculum](help:admin-markets-and-curriculum).
3. Load and approve questions, then open topics for teachers. See [questions](help:admin-load-and-approve-questions).
4. Give colleagues their [staff access](help:admin-staff-and-accounts).
5. Appoint reviewers and set their fees. See [reviewers](help:admin-reviewers-and-pay).
6. Move the market to **Active** once its readiness check passes.

## Before taking money

1. Set the free practice allowance, the Coin price and the plans. See [payments](help:admin-access-prices-payments).
2. Ask the owner to set the Paystack key and webhook, and test a payment.
3. Only then switch online payments on.

## Before opening extra features

1. Decide which [feature switches](help:admin-feature-switches) to turn on.
2. Publish the matching help guide for each one. See [help guides](help:admin-support-and-content).

## Load the school list

Open **School directory** and import the list, so students and teachers can pick their school. See [schools](help:admin-schools-families-sponsors).$g$,
'getting-started', array['admin']::text[], 2, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-feature-switches', 'Feature switches', 'Turn built features on or off safely, understand what each depends on, and publish the matching guide.',
$g$# Feature switches

![The feature switches page](/help-images/admin-feature-switches.webp)

Open **Feature switches**. Only a super administrator sees it.

## Change a switch

1. Search, or filter by **All**, **On**, **Off** or **Not installed**.
2. Read what the switch does when on and when off.
3. Press **Turn on** or **Turn off** and confirm. Safety switches ask you to confirm that you are changing a safety rule.

- Turning a feature off never deletes its data.
- Some switches need another one on first. The page says which.
- **Not installed here** means the database change for that feature has not been applied.
- Every change is recorded in the audit log.
- Challenges, competitions and classes have no switch.

## Publish the guide with the feature

Help guides for switched-off features are kept as drafts. When you switch a feature on, open **Help guides**, filter **Drafts**, publish the matching guide, and add a link to it in the index guide for each audience. When you switch it off, switch the guide back to draft.

- Family workspace: its guides are already published.
- Marketplace: Sell your end-of-term questions; Buy and practise a question set.
- School directory: Set up your school.
- Paid challenge places: Add more players to your quiz.
- Repeat assignments: Repeat an assignment every week.
- Mock exams: Build a mock exam; Share or sell a mock exam.
- Inter-school: the three inter-school guides.
- Academic League: the three League guides.
- Affiliate programme: Refer and earn.

## This help section

The switch **Administrator guides in Help** shows these staff guides to administrators and support staff. Nobody else can read them, whether it is on or off.$g$,
'getting-started', array['admin']::text[], 3, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-markets-and-curriculum', 'Markets and curriculum', 'Create a country market, register its curriculum, approve official sources and load the structure.',
$g$# Markets and curriculum

## Create the market

1. Open **Market Setup** and press **New market**.
2. Enter the country codes and name, currency, time zone, locale, the education levels, grades and subjects, the self-practice grade policy, and whether sponsors and competitions are available. Tick **Test market** for one that real users must never see.
3. Save.

## Register the curriculum

1. In **Register a curriculum**, give the code, name, version, effective dates, the source document and its SHA-256 fingerprint.
2. It starts inactive.

## Approve the official sources

1. Open **Curriculum Sources**. Set the official publishing domains.
2. Choose the country, upload the source package, **Validate package**, then **Confirm import**.
3. Fetch or upload each PDF, check it, **Approve**, then **Activate**.

## Load the structure

Open **Curriculum Structure**, choose the curriculum, choose the verified CSV for that level and press **Load structure**. Existing items are left unchanged. Each level (Primary, JHS, SHS) goes into its own curriculum.

## Go live

Back in **Market Setup**, activate the curriculum under **Curricula and sources**. A market cannot become **Active** until its readiness check passes. The page lists what is blocking it. Requests from people who want to change country are under **Country changes**.$g$,
'practise', array['admin']::text[], 10, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-load-and-approve-questions', 'Load, review and approve questions', 'Load question files, check them, approve batches, open topics and watch quality.',
$g$# Load, review and approve questions

![The load questions page](/help-images/admin-load-questions.webp)

## Load

1. Open **Load Questions** and choose the curriculum. It needs an approved source and loaded structure.
2. Choose your .csv, .txt or .xlsx files. Each file is checked on its own.
3. Open **Details** for any file that needs attention, fix it and choose it again.
4. Press **Load**. Keep the page open. If it stops, continue from where it stopped.

Loaded questions are **not** visible to learners yet.

## Approve a batch

1. Open **Approve Batches** and press **Review sample**.
2. Read each question. Tick it only if the marked answer is certainly right and the wrong options are believable.
3. Write what you checked and press **Approve and publish**.

You can **Revoke** an approval (the questions go back to review) or **Discard** a batch.

## Open topics to teachers

Open **Topics for Teachers**. A topic is ready when it holds its target number of approved questions. Press **Open all ready topics**, or open by subject.

## Other tools

- **Content Operations**: review single questions, edit them, see coverage and set coverage targets.
- **Content Factory**: plan question generation campaigns. Everything goes to expert review; nothing is published automatically.
- **Content Quality**: questions learners report or find unusually hard.$g$,
'practise', array['admin']::text[], 11, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-access-prices-payments', 'Subscriptions, prices and online payment', 'Free allowance, granting a subscription, the Coin price, switching payments on and the pricing page.',
$g$# Subscriptions, prices and online payment

![The access and subscriptions page](/help-images/admin-access.webp)

## Free allowance

Open **Access & Subscriptions**. Set how many free practice sessions a learner gets. **Switch off** makes practice unlimited.

## Grant a subscription by hand

Use this after you receive a payment: enter the learner's email, the plan, the days and the payment reference, then **Grant**. A second grant extends the first.

## Online payment

1. The owner sets the Paystack secret key in the hosting settings and the webhook address https://www.quizbox.io/api/payments/webhook/paystack in Paystack.
2. Set the **Price of one Coin**.
3. Press **Switch payments on**.

## Challenge places

**Seat limits** decide whether challenges and competitions beyond the free places cost Coins.

## Prices

Open **Prices** to set what the pricing page shows: name, who it is for, price in cedis, what is included and the sale dates. Plans bought by card or mobile money use QuizBox checkout; leave their link empty. For a sale paid by an outside link, grant the subscription yourself.$g$,
'payments', array['admin']::text[], 20, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-refunds-payouts-affiliates', 'Refunds, payment checks, payouts and affiliates', 'Handle refund requests, settle payments that did not arrive, and pay reviewers, sellers and affiliates.',
$g$# Refunds, payment checks, payouts and affiliates

## Refunds

1. Open **Refunds** and search by reference or buyer email.
2. Follow the policy: 7 days; a duplicate charge comes back as Coins; cash only if none of the purchase's Coins were used and no plan was granted.
3. Refund cash on the Paystack dashboard first, then record the outcome.

## Payment checks

Open **Payment checks** and press **Check now**. **Paid, not recorded** and **Paid, not delivered** need **Settle now**. Settling twice cannot credit twice.

## Marketplace payouts

In **Marketplace Governance**, pay each request from your own mobile money or bank account, then enter the transfer reference and mark it paid.

## Reviewer pay

See [reviewers and their pay](help:admin-reviewers-and-pay).

## Affiliates

Open **Affiliates**. A commission policy must be saved and approved by a second person before anything accrues. Check an applicant's identity and payout details before approving. The programme switch asks you to confirm the checks listed on the page.$g$,
'payments', array['admin']::text[], 21, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-staff-and-accounts', 'Staff access and accounts', 'Give colleagues only the tabs they need, look up accounts, suspend one and read the audit trail.',
$g$# Staff access and accounts

## Give a colleague access

1. The person signs up for a QuizBox account first.
2. Open **Staff access**, find them by email.
3. Tick the workflows: **Content team**, **Support desk** or **Finance**, and their individual tabs. Finance shows money records.
4. **Save access**. **Withdraw all access** removes it.

Staff access has its own feature switch. Super administrators are not managed on this page.

## Accounts

Open **Platform Operations** to search by name, email or organization, and **Suspend** or **Activate** an account. The page also shows activity by market, the audit trail and recent failures.

## Export data

**Export data** downloads CSV or Excel files, up to 50,000 rows each. Each download is recorded. The files can hold personal data: delete them when you are done.$g$,
'account', array['admin']::text[], 30, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-schools-families-sponsors', 'Schools, families, sponsors and young learners', 'The school directory, sponsor verification, family approvals and young learners'' privacy requests.',
$g$# Schools, families, sponsors and young learners

## School directory

- **Add one school**, or **Import list** from a CSV with the columns school_name, ownership, region, district, levels and optionally town.
- Review schools people added: **Approve**, **Reject**, or merge a look-alike into the existing one.

## Sponsor verification

Open **Sponsor verification**. Verify only what you can confirm outside QuizBox. A reason is required to decline, and the sponsor reads it.

## Families

**Families** is mostly read-only. Approve a sponsor's link to a child with no guardian only after checking the sponsor. Alumni applications to create a family are decided there too.

## Young learners (privacy)

- Erase a child's personal data when a guardian or school asks in writing: find the username, record who asked and why, and **Erase**. This cannot be undone.
- Move a leaving teacher's young learners to another teacher.
- Automatic erasure of accounts ended more than 12 months ago stays off until the retention rule is confirmed.$g$,
'account', array['admin']::text[], 31, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-reviewers-and-pay', 'Reviewers, workload and reviewer pay', 'Approve reviewer applications, set workload policies and fees, and pay completed reviews.',
$g$# Reviewers, workload and reviewer pay

## Applications

Open **Reviewer Applications**. Read the details, choose the subjects and grades the teacher may review, and **Approve** or **Decline**. Approval and senior-review rights are granted by the owner.

## Workload

- **SME Workforce**: set daily limits and queues, preview or run the scheduler, pause a reviewer and release or move their work.
- **SME Reviews**: assign a question by hand and follow the queue.
- **Reviewer Policy**: the rules reviewers are told.

## Fees and payment

1. In **Compensation**, create the policy and fees. Questions with no fee set cannot be picked from the pool.
2. Release or hold earnings after quality checks, with a note.
3. Create a payout batch, **Approve**, pay it, then **Mark Paid**.

**SME Performance** shows quality and speed for each reviewer.$g$,
'assignments', array['admin']::text[], 40, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-support-and-content', 'Support, enquiries, help guides and public content', 'Answer people, write and publish help guides, videos and posts, publish policies and manage social links.',
$g$# Support, enquiries, help guides and public content

## Support

- **Support requests**: answer, add an internal note and set the status. Send payment questions to **Refunds**.
- **Enquiry Inbox**: messages from the public forms. Closed enquiries are kept 24 months and spam 90 days.
- **Support**: open tickets, errors and page crashes.

## Help guides

![The help guides editor](/help-images/admin-help-guides.webp)

1. Open **Help guides**. Filter by **Published** or **Drafts**.
2. Press **New guide**, or **Edit**.
3. Choose the title, web name, topic, order, summary and who it is for.
4. Write with # headings, - bullets, 1. steps, **bold** and links to other guides: the words in square brackets, then help: and the other guide's web name in round brackets. A picture goes on its own line: an exclamation mark, then the description in square brackets, then immediately the address of a picture under /help-images/ in round brackets. The file must already be on the site.
5. **Preview**, then **Save and publish** or **Switch back to draft**.

Guides for **Administrators** are shown only to staff. Do not link a help video to one, because the video's own settings do not hide the guide's title.

## Videos and posts

- **Help videos**: paste a YouTube link, choose the guides it explains and publish.
- **Posts**: publish news with a flyer and share the link.

## Policies

Write or upload each policy, **Save draft**, then publish. A published version cannot be edited. Tick **People must accept again** only for a real change.

## Social channels

Add channels and switch the list on to replace the built-in one in the menu.$g$,
'safety', array['admin']::text[], 50, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-competitions-marketplace-partners', 'Challenges, competitions, marketplace and partners', 'Act on reported challenges, approve inter-school competitions and question sets, and manage partners.',
$g$# Challenges, competitions, marketplace and partners

## Challenge reports

Three different reporters hide a public challenge until you decide: **Take down**, **Dismiss** or **Restore**.

## Competition operations

**Competition Operations** shows participation, teams, results and sponsorship.

## Inter-school (when switched on)

Open **Inter-school** to approve competitions or send them back, set the sponsorship price, record invoice payments, finalise rounds, decide disputes and withdraw a certificate.

## Marketplace

In **Marketplace Governance**: open or close the Marketplace, verify sellers, review each set (**Approve** or **Send back** with a reason), and reverse a sale if a refund did not do it by itself.

## Partners

**Partner Integrations** serves schools and companies that buy licences outside QuizBox. Add the partner, verify it, create and approve the contract, set up sign-in, and switch the gateway on only after a test.$g$,
'challenges', array['admin']::text[], 60, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-academic-league', 'The Academic League: setup to publication', 'The order of work: regions and terms, enrolments, evidence, scoring, results, badges and leaderboards.',
$g$# The Academic League: setup to publication

Everything here is behind switches. Turn them on in this order; the switch page tells you what each one needs.

## Set up

1. Switch on **regions, periods and enrolments**.
2. Open **Academic League setup**: add regions and districts, link schools, add the terms, then create enrolments for existing learners.
3. Schools and teachers keep the **Academic League roster** correct.

## Evidence and scoring

1. Switch on the **evidence ledger** and the switches that record answers.
2. Create the **scoring policy**. A second administrator approves it. An approved version never changes.
3. Use **Scoring methodology and dry run** to see what would happen. It writes nothing.

## Results and badges

1. After a term ends, **Results and corrections**: work out results. Withdraw or re-mark a faulty question there, then work the term out again.
2. **Integrity review**: answer review requests and place holds.
3. **Issue Q-Badges**: check the list, then issue. A badge can be revoked but not deleted.
4. **Leaderboard publication**: prepare a draft, check the names, approve and publish. Publishing shows names to anyone.

## What people see

Open the learner, parent, school and teacher pages only when their switches are on, and publish the League help guides at the same time.

Some screens ask for a question ID or learner ID. Copy it from the content or ranking pages.$g$,
'classes', array['admin']::text[], 70, 'published', now()) on conflict (slug) do nothing;

-- Corrections to guides that no longer matched the screens. A guide an administrator has edited is left alone.

update public.help_articles set title = 'Parents and guardians: create your family workspace', summary = 'Create a private Family workspace, add your child or link their existing QuizBox account, and see what you can do together.', updated_at = now(),
body = $g$# Parents and guardians: create your family workspace

Your Family workspace brings your children's QuizBox learning together in one private place. You can add a child, or link a child who already has a QuizBox account. Each child keeps their own student account and can still join their school class.

![The family workspace](/help-images/family-home.webp)

## Before you start

- You need your own adult QuizBox account.
- On the sign-up page, under **I am a**, choose **Parent or guardian**. After you confirm your email and sign in, enter your contact email on the page **Set up your account**. See [create your account](help:create-your-account).
- If **Family** is not in your menu, the Family workspace is not open yet. Support can tell you when it is.

## Create your family

1. Sign in, open **Family** in the menu and choose **Family workspace**. The first time you open it, QuizBox sets up your workspace for you.
2. To make an account for a child, press **+ Add child** and fill in their details. See [add a child](help:add-a-child).
3. Copy the workspace link shown for your child and send it to them. They choose their own password and sign in with the username you can see. The link works once.

## Link a child who already uses QuizBox

1. In your Family workspace, press **Link an existing student**.
2. Enter the email address your child uses on QuizBox and send the request.
3. Your child must accept it on their Home page. A link to an existing account lets you follow progress and buy Coins or a subscription, but you cannot give work. To give work, add the child with **Add child**.

## What you can do in the workspace

- See each linked child's completed work, their average for the month and the work still to do.
- Give approved practice work and follow results, for children you added with **Add child**.
- Give them question sets you bought, or invite them to challenges, again for children you added with **Add child**.
- Buy Coins or a subscription for one child or several in one checkout.

## Support a student who is not your child

As a sponsor you can link to a student by email with **Link an existing student**. A sponsor link lets you see their progress and buy Coins or a subscription. It does not let you give them work.

- The student accepts the request. For a child whose account a school or parent manages, or a child under 13, their parent or guardian accepts it first. If no guardian is linked, QuizBox staff decide.
- Alumni and old students' associations take part in a school's competitions by invitation. To support selected students through a family, apply for approval from your Family workspace. QuizBox staff or the school's administrator decide.

## Privacy and access

- You only see children linked to your family.
- If you remove a child from your family, your link ends. Their QuizBox account, school and results stay the same.
- Children under 13 cannot pay online, so you arrange their Coins or subscriptions.

Need help? [Contact support](/contact).$g$
where slug = 'parents-and-family-workspace' and updated_by is null and body is distinct from $g$# Parents and guardians: create your family workspace

Your Family workspace brings your children's QuizBox learning together in one private place. You can add a child, or link a child who already has a QuizBox account. Each child keeps their own student account and can still join their school class.

![The family workspace](/help-images/family-home.webp)

## Before you start

- You need your own adult QuizBox account.
- On the sign-up page, under **I am a**, choose **Parent or guardian**. After you confirm your email and sign in, enter your contact email on the page **Set up your account**. See [create your account](help:create-your-account).
- If **Family** is not in your menu, the Family workspace is not open yet. Support can tell you when it is.

## Create your family

1. Sign in, open **Family** in the menu and choose **Family workspace**. The first time you open it, QuizBox sets up your workspace for you.
2. To make an account for a child, press **+ Add child** and fill in their details. See [add a child](help:add-a-child).
3. Copy the workspace link shown for your child and send it to them. They choose their own password and sign in with the username you can see. The link works once.

## Link a child who already uses QuizBox

1. In your Family workspace, press **Link an existing student**.
2. Enter the email address your child uses on QuizBox and send the request.
3. Your child must accept it on their Home page. A link to an existing account lets you follow progress and buy Coins or a subscription, but you cannot give work. To give work, add the child with **Add child**.

## What you can do in the workspace

- See each linked child's completed work, their average for the month and the work still to do.
- Give approved practice work and follow results, for children you added with **Add child**.
- Give them question sets you bought, or invite them to challenges, again for children you added with **Add child**.
- Buy Coins or a subscription for one child or several in one checkout.

## Support a student who is not your child

As a sponsor you can link to a student by email with **Link an existing student**. A sponsor link lets you see their progress and buy Coins or a subscription. It does not let you give them work.

- The student accepts the request. For a child whose account a school or parent manages, or a child under 13, their parent or guardian accepts it first. If no guardian is linked, QuizBox staff decide.
- Alumni and old students' associations take part in a school's competitions by invitation. To support selected students through a family, apply for approval from your Family workspace. QuizBox staff or the school's administrator decide.

## Privacy and access

- You only see children linked to your family.
- If you remove a child from your family, your link ends. Their QuizBox account, school and results stay the same.
- Children under 13 cannot pay online, so you arrange their Coins or subscriptions.

Need help? [Contact support](/contact).$g$;

update public.help_articles set title = 'Join a class with a class code', summary = 'Use the code from your teacher to join your class and see your assignments.', updated_at = now(),
body = $g$# Join a class with a class code

![The My Classes page with the Join a class box](/help-images/student-classes.webp)

Your teacher gives you a class code. It looks like this: **QB7-X4T9**.

## Steps

1. Ask your teacher for the class code.
2. Open **My Classes** in the menu. The page is headed **Assignments**.
3. Under **Join a class**, type the code. Capital letters are added for you.
4. Press **Join class**. You will see a message that you have joined, with the name of the class.

After you join, your teacher's assignments appear on the same page.

## If it does not work

- If you see **That class code was not found**, check each letter and number. Look out for 0 (zero) and O, and for 1 (one) and I.
- A class code can stop working after a while. Ask your teacher for a new one.
- Still stuck? [Send us a request](help:contact-support).$g$
where slug = 'join-a-class' and updated_by is null and body is distinct from $g$# Join a class with a class code

![The My Classes page with the Join a class box](/help-images/student-classes.webp)

Your teacher gives you a class code. It looks like this: **QB7-X4T9**.

## Steps

1. Ask your teacher for the class code.
2. Open **My Classes** in the menu. The page is headed **Assignments**.
3. Under **Join a class**, type the code. Capital letters are added for you.
4. Press **Join class**. You will see a message that you have joined, with the name of the class.

After you join, your teacher's assignments appear on the same page.

## If it does not work

- If you see **That class code was not found**, check each letter and number. Look out for 0 (zero) and O, and for 1 (one) and I.
- A class code can stop working after a while. Ask your teacher for a new one.
- Still stuck? [Send us a request](help:contact-support).$g$;

update public.help_articles set title = 'Do an assignment from your teacher', summary = 'Find your assignments, start one and see your result.', updated_at = now(),
body = $g$# Do an assignment from your teacher

## Find it

1. First [join your class](help:join-a-class) with the code from your teacher.
2. Open **My Classes** in the menu. Your teacher's work is listed on that page. It also appears on **Home** and under **Practise**.

## Do it

1. Press **Start**.
2. Answer every question. Look at the time limit and the due date.
3. Press **Submit** when you are ready. If some answers are not saved yet, the page tells you; check your connection and press **Submit** again.

Some assignments let you try more than once. Your teacher sets the number of attempts.

## Your result

Your result is saved under **Progress**, and your teacher can see it. See [your results and progress](help:results-and-progress).

If an assignment does not appear, check that you joined the right class, then [ask us for help](help:contact-support).$g$
where slug = 'do-an-assignment' and updated_by is null and body is distinct from $g$# Do an assignment from your teacher

## Find it

1. First [join your class](help:join-a-class) with the code from your teacher.
2. Open **My Classes** in the menu. Your teacher's work is listed on that page. It also appears on **Home** and under **Practise**.

## Do it

1. Press **Start**.
2. Answer every question. Look at the time limit and the due date.
3. Press **Submit** when you are ready. If some answers are not saved yet, the page tells you; check your connection and press **Submit** again.

Some assignments let you try more than once. Your teacher sets the number of attempts.

## Your result

Your result is saved under **Progress**, and your teacher can see it. See [your results and progress](help:results-and-progress).

If an assignment does not appear, check that you joined the right class, then [ask us for help](help:contact-support).$g$;

update public.help_articles set title = 'Your work from school and family', summary = 'See who gave each piece of work, and filter your assignments to school or family work.', updated_at = now(),
body = $g$# Your work from school and family

Your work can come from your teacher at school, or from a parent or guardian who has a family workspace. Both appear on your **My Classes** page, and each one is labelled.

## What the labels mean

- **School**: work from your teacher, for one of your classes.
- **Family**: work a parent or guardian gave you.

## Steps

1. Open **My Classes** in the menu.
2. If you have family work, you see **All**, **School** and **Family** above the list.
3. Press **Family** or **School** to see only that work.
4. Press **Start** on any item to begin it.

## Good to know

- The same title can come from both. Check the label before you start.
- Your results for every piece of work appear in **Progress**.$g$
where slug = 'your-work-from-school-and-family' and updated_by is null and body is distinct from $g$# Your work from school and family

Your work can come from your teacher at school, or from a parent or guardian who has a family workspace. Both appear on your **My Classes** page, and each one is labelled.

## What the labels mean

- **School**: work from your teacher, for one of your classes.
- **Family**: work a parent or guardian gave you.

## Steps

1. Open **My Classes** in the menu.
2. If you have family work, you see **All**, **School** and **Family** above the list.
3. Press **Family** or **School** to see only that work.
4. Press **Start** on any item to begin it.

## Good to know

- The same title can come from both. Check the label before you start.
- Your results for every piece of work appear in **Progress**.$g$;

update public.help_articles set title = 'Create a class and send the class code', summary = 'Set up a class, copy its code and give it to your learners.', updated_at = now(),
body = $g$# Create a class and send the class code

![The Classes page](/help-images/teacher-classes.webp)

A class is a group of learners that you set work for.

## Create the class

1. Open **Classes** in the menu.
2. Under **Create class**, choose the **Curriculum**, **Education level**, **Grade / form** and **Subject**.
3. Type the **Class name** and **Academic year**, and choose the **Term**.
4. Press **Create class**.

## Send the class code

1. Under **Your classes**, find your class. Its **Join code** is shown.
2. Press **Copy code**.
3. Send the code to your learners, or write it on the board.
4. Tell them to open **My Classes** and use **Join a class**. See [how to join a class](help:join-a-class).

## Good to know

- **Details** shows who has joined and lets you rename the class. **Archive** closes it.
- Only learners with the code can join. Keep it inside your class.
- Learners under 13 can join with a class code, or you can [add them yourself](help:add-young-learners).
- Next, [create an assignment](help:create-an-assignment).$g$
where slug = 'create-a-class' and updated_by is null and body is distinct from $g$# Create a class and send the class code

![The Classes page](/help-images/teacher-classes.webp)

A class is a group of learners that you set work for.

## Create the class

1. Open **Classes** in the menu.
2. Under **Create class**, choose the **Curriculum**, **Education level**, **Grade / form** and **Subject**.
3. Type the **Class name** and **Academic year**, and choose the **Term**.
4. Press **Create class**.

## Send the class code

1. Under **Your classes**, find your class. Its **Join code** is shown.
2. Press **Copy code**.
3. Send the code to your learners, or write it on the board.
4. Tell them to open **My Classes** and use **Join a class**. See [how to join a class](help:join-a-class).

## Good to know

- **Details** shows who has joined and lets you rename the class. **Archive** closes it.
- Only learners with the code can join. Keep it inside your class.
- Learners under 13 can join with a class code, or you can [add them yourself](help:add-young-learners).
- Next, [create an assignment](help:create-an-assignment).$g$;

update public.help_articles set title = 'Getting started as a learner', summary = 'Your first steps on QuizBox: sign up, choose your class, add your subjects and find your way around.', updated_at = now(),
body = $g$# Getting started as a learner

QuizBox helps you practise your school subjects, join challenges and competitions, and see how you are improving.

## Your first steps

1. [Create your account](help:create-your-account) and choose **Student**.
2. Choose your education level and class, so you see questions for your level.
3. On **Home**, [add the subjects](help:add-your-subjects) your school teaches.
4. [Join your class](help:join-a-class) if your teacher gave you a code.
5. Open **Practise** and try a few questions.

![The learner home page](/help-images/student-home.webp)

## The menu

- **Home**: your next task and your subjects.
- **My Learning Plan**: work scheduled for each day. See [your learning plan](help:student-learning-plan).
- **Practise**: short practice sets with instant feedback.
- **My Classes**: join a class and see work from your teacher or family.
- **Compete**, **Challenges**, **My challenges** and **Create and share**: quizzes you join or make.
- Under **My learning**: **Progress**, **Tests & Practice**, **Marketplace** and **My question sets**.
- Under **Me**: **Notifications**, **Unfinished work**, **Subscribe** and **Account**.

## Free sessions

New learners get a small number of free practice sessions. When they are used, you need a plan to carry on. See [subscribe, Coins and paying](help:subscribe-and-coins).

If you are stuck, [send us a request](help:contact-support).$g$
where slug = 'getting-started-learner' and updated_by is null and body is distinct from $g$# Getting started as a learner

QuizBox helps you practise your school subjects, join challenges and competitions, and see how you are improving.

## Your first steps

1. [Create your account](help:create-your-account) and choose **Student**.
2. Choose your education level and class, so you see questions for your level.
3. On **Home**, [add the subjects](help:add-your-subjects) your school teaches.
4. [Join your class](help:join-a-class) if your teacher gave you a code.
5. Open **Practise** and try a few questions.

![The learner home page](/help-images/student-home.webp)

## The menu

- **Home**: your next task and your subjects.
- **My Learning Plan**: work scheduled for each day. See [your learning plan](help:student-learning-plan).
- **Practise**: short practice sets with instant feedback.
- **My Classes**: join a class and see work from your teacher or family.
- **Compete**, **Challenges**, **My challenges** and **Create and share**: quizzes you join or make.
- Under **My learning**: **Progress**, **Tests & Practice**, **Marketplace** and **My question sets**.
- Under **Me**: **Notifications**, **Unfinished work**, **Subscribe** and **Account**.

## Free sessions

New learners get a small number of free practice sessions. When they are used, you need a plan to carry on. See [subscribe, Coins and paying](help:subscribe-and-coins).

If you are stuck, [send us a request](help:contact-support).$g$;

update public.help_articles set title = 'Find your way around QuizBox', summary = 'The top bar, the menu on the left, and where to find search, notifications, help and your account.', updated_at = now(),
body = $g$# Find your way around QuizBox

Every signed-in page has the same places to look.

## The top bar

- **Search** (the magnifying glass): find a page, a class or a guide.
- **Bell**: your [notifications](help:notifications).
- **Help**: the Help centre.
- **Support**: [send a request](help:contact-support) to our team.
- **Account** and **Sign out**.

Where the newer menus are switched on, your initials open one menu with Account, Help and Sign out.

## The menu on the left

The menu shows only what your account can use.

- **Learners**: Home, My Learning Plan, Practise, My Classes, Compete, Challenges and more.
- **Teachers**: Dashboard, Schedule classwork, Classes, Young learners, Assignments, Gradebook, Question Banks and Practise questions, then **Explore**.
- **School leaders**: the School workspace with Overview, Classes, Teachers, Learners and Performance.
- **Parents and sponsors**: Dashboard, Parent view, Challenges, Competitions and Marketplace, plus **Family** when it is open.

On a phone, the menu is behind the **More** button.

## All guides for you

- [Learners](help:help-for-students)
- [Parents and guardians](help:help-for-parents)
- [Teachers](help:help-for-teachers)
- [School leaders](help:help-for-schools)
- [Sponsors](help:help-for-sponsors)$g$
where slug = 'find-your-way-around' and updated_by is null and body is distinct from $g$# Find your way around QuizBox

Every signed-in page has the same places to look.

## The top bar

- **Search** (the magnifying glass): find a page, a class or a guide.
- **Bell**: your [notifications](help:notifications).
- **Help**: the Help centre.
- **Support**: [send a request](help:contact-support) to our team.
- **Account** and **Sign out**.

Where the newer menus are switched on, your initials open one menu with Account, Help and Sign out.

## The menu on the left

The menu shows only what your account can use.

- **Learners**: Home, My Learning Plan, Practise, My Classes, Compete, Challenges and more.
- **Teachers**: Dashboard, Schedule classwork, Classes, Young learners, Assignments, Gradebook, Question Banks and Practise questions, then **Explore**.
- **School leaders**: the School workspace with Overview, Classes, Teachers, Learners and Performance.
- **Parents and sponsors**: Dashboard, Parent view, Challenges, Competitions and Marketplace, plus **Family** when it is open.

On a phone, the menu is behind the **More** button.

## All guides for you

- [Learners](help:help-for-students)
- [Parents and guardians](help:help-for-parents)
- [Teachers](help:help-for-teachers)
- [School leaders](help:help-for-schools)
- [Sponsors](help:help-for-sponsors)$g$;

update public.help_articles set title = 'Start a practice session', summary = 'Practise a subject with instant feedback and see your results afterwards.', updated_at = now(),
body = $g$# Start a practice session

![The Practise page](/help-images/student-practise.webp)

Practice sessions are short sets of questions. You see straight away whether you were right, with an explanation.

## Build your own

1. Open **Practise**.
2. Under **Build your practice**, choose a subject.
3. Choose a mode: **Random mix**, **Choose topics** or **Study a topic** (one topic, easy to hard).
4. Choose the number of questions and start.

To prepare for a test with several subjects, use **Prepare across subjects**: tick two or more subjects and choose how many questions from each.

## Or take a shortcut

- **Jump back in**: a quick set, your weakest subject, or a set you did not finish.
- **Choose a practice set**: filter by subject and difficulty.

## Answer

![Instant feedback after an answer](/help-images/student-answer-feedback.webp)

1. Choose your answer and press **Check answer**.
2. Read the explanation, even when you were right.
3. Press **Finish practice** at the end. Your result is saved under **Progress**.

You can **Report a problem** on any question that looks wrong.

## Free sessions

New learners get a few free sessions. Then you are taken to [Subscribe](help:subscribe-and-coins). Teachers can try questions from **Practise questions**.$g$
where slug = 'practice-session' and updated_by is null and body is distinct from $g$# Start a practice session

![The Practise page](/help-images/student-practise.webp)

Practice sessions are short sets of questions. You see straight away whether you were right, with an explanation.

## Build your own

1. Open **Practise**.
2. Under **Build your practice**, choose a subject.
3. Choose a mode: **Random mix**, **Choose topics** or **Study a topic** (one topic, easy to hard).
4. Choose the number of questions and start.

To prepare for a test with several subjects, use **Prepare across subjects**: tick two or more subjects and choose how many questions from each.

## Or take a shortcut

- **Jump back in**: a quick set, your weakest subject, or a set you did not finish.
- **Choose a practice set**: filter by subject and difficulty.

## Answer

![Instant feedback after an answer](/help-images/student-answer-feedback.webp)

1. Choose your answer and press **Check answer**.
2. Read the explanation, even when you were right.
3. Press **Finish practice** at the end. Your result is saved under **Progress**.

You can **Report a problem** on any question that looks wrong.

## Free sessions

New learners get a few free sessions. Then you are taken to [Subscribe](help:subscribe-and-coins). Teachers can try questions from **Practise questions**.$g$;

update public.help_articles set title = 'Getting started for schools', summary = 'How to get the School workspace, what it shows, and how your teachers and classes fit together.', updated_at = now(),
body = $g$# Getting started for schools

The **School** workspace gives a school leader an overview of the classes, teachers and learners.

## Get the workspace

1. [Create your account](help:create-your-account).
2. Ask QuizBox to add you as an administrator of your school: use the school enquiry on the [contact page](/contact), or [send a request](help:contact-support).
3. Open the School workspace. If it says **No school linked to your account**, you have not been added yet.

## What you will find

- **Overview**, **Classes**, **Teachers**, **Learners** and **Performance**. See [classes and learners](help:school-classes-and-learners) and [performance](help:school-performance).

## How the work gets done

- Teachers [create the classes](help:create-a-class) and [publish the work](help:create-an-assignment).
- Learners [join with a class code](help:join-a-class).
- Children under 13 get sign-ins [created by their teacher](help:add-young-learners), with the school's consent.
- A subscription for children under 13 is arranged by the school or a parent. See [paying](help:subscribe-and-coins).$g$
where slug = 'getting-started-school' and updated_by is null and body is distinct from $g$# Getting started for schools

The **School** workspace gives a school leader an overview of the classes, teachers and learners.

## Get the workspace

1. [Create your account](help:create-your-account).
2. Ask QuizBox to add you as an administrator of your school: use the school enquiry on the [contact page](/contact), or [send a request](help:contact-support).
3. Open the School workspace. If it says **No school linked to your account**, you have not been added yet.

## What you will find

- **Overview**, **Classes**, **Teachers**, **Learners** and **Performance**. See [classes and learners](help:school-classes-and-learners) and [performance](help:school-performance).

## How the work gets done

- Teachers [create the classes](help:create-a-class) and [publish the work](help:create-an-assignment).
- Learners [join with a class code](help:join-a-class).
- Children under 13 get sign-ins [created by their teacher](help:add-young-learners), with the school's consent.
- A subscription for children under 13 is arranged by the school or a parent. See [paying](help:subscribe-and-coins).$g$;

update public.help_articles set title = 'Getting started as a teacher', summary = 'Set up your first class, add learners, publish an assignment, and find your way around the teacher menu.', updated_at = now(),
body = $g$# Getting started as a teacher

QuizBox lets you set work from approved, curriculum-aligned questions and see how your learners do.

## What is in your menu

- **Dashboard**: what needs you today. See [your dashboard](help:teacher-dashboard).
- **Schedule classwork**: [quick work for a day](help:schedule-classwork).
- **Classes**: [create a class](help:create-a-class) and give learners its code.
- **Young learners**: [sign-ins for children under 13](help:add-young-learners).
- **Assignments**: [publish work](help:create-an-assignment), or [assign by topic](help:assign-by-topic).
- **Gradebook**: [your learners' results](help:gradebook-and-submissions).
- **Question Banks** and **Practise questions**: [look through the questions](help:teacher-question-banks).
- **Explore**: challenges, competitions and the Marketplace.

## Your school

You choose your school when you sign up as a teacher. If it is not set, use the card **Set up your school** on your dashboard, when it is shown.

## If you are also a parent or guardian

When it is open for your account, **Family** appears in your menu.

## A good first week

1. Create your class.
2. Give learners the class code, or add young learners yourself.
3. Publish a short assignment on a topic you are teaching.
4. After your learners submit, open the **Gradebook**.

Stuck? [Send us a request](help:contact-support).$g$
where slug = 'getting-started-teacher' and updated_by is null and body is distinct from $g$# Getting started as a teacher

QuizBox lets you set work from approved, curriculum-aligned questions and see how your learners do.

## What is in your menu

- **Dashboard**: what needs you today. See [your dashboard](help:teacher-dashboard).
- **Schedule classwork**: [quick work for a day](help:schedule-classwork).
- **Classes**: [create a class](help:create-a-class) and give learners its code.
- **Young learners**: [sign-ins for children under 13](help:add-young-learners).
- **Assignments**: [publish work](help:create-an-assignment), or [assign by topic](help:assign-by-topic).
- **Gradebook**: [your learners' results](help:gradebook-and-submissions).
- **Question Banks** and **Practise questions**: [look through the questions](help:teacher-question-banks).
- **Explore**: challenges, competitions and the Marketplace.

## Your school

You choose your school when you sign up as a teacher. If it is not set, use the card **Set up your school** on your dashboard, when it is shown.

## If you are also a parent or guardian

When it is open for your account, **Family** appears in your menu.

## A good first week

1. Create your class.
2. Give learners the class code, or add young learners yourself.
3. Publish a short assignment on a topic you are teaching.
4. After your learners submit, open the **Gradebook**.

Stuck? [Send us a request](help:contact-support).$g$;

-- Pictures for guides whose words are unchanged: placed under the title, once, and only where nobody has edited the guide.

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Assignments page](/help-images/teacher-assignments.webp)' || chr(10))
where slug = 'create-an-assignment' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Young learners page](/help-images/teacher-young-learners.webp)' || chr(10))
where slug = 'add-young-learners' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The Give work page in the family workspace](/help-images/family-give-work.webp)' || chr(10))
where slug = 'give-work-to-children' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The family workspace](/help-images/family-home.webp)' || chr(10))
where slug = 'family-workspace-start' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![Coins and wallet in the family workspace](/help-images/family-coins.webp)' || chr(10))
where slug = 'pay-for-children' and updated_by is null and body not like '%/help-images/%';

update public.help_articles set updated_at = now(), body = regexp_replace(body, '^(#[^\n]*\n)', '\1' || chr(10) || '![The learner Progress page](/help-images/student-progress.webp)' || chr(10))
where slug = 'results-and-progress' and updated_by is null and body not like '%/help-images/%';

commit;
notify pgrst, 'reload schema';
