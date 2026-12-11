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
