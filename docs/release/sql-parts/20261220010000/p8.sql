insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('admin-load-and-approve-questions', 'Load, review and approve questions', 'Load question files, check them, approve batches, open topics and watch quality.',
$g$# Load, review and approve questions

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
