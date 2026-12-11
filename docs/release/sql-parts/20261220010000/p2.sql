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
