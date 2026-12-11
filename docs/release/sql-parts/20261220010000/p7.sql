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
