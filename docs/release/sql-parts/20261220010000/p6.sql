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
