# Weekly sponsored competitions: design and build plan

Status: design, slice 1 (series copies) and slice 2 (no repeated questions), slice 3 (prize ledger) are merged; the organiser and winner screens (part of slice 5, branch `claude/series-prize-screens`) are written. **Nothing is applied to Preview or Production. Every switch is off.**

## What we want

A free, sponsor-funded, inter-school competition that repeats every week, open to all levels and subjects (and mocks), used to bring new learners to QuizBox from social media. About 100 questions over 3 rounds. The top 3 individuals each week win GH¢200, GH¢100 and GH¢50. Some weeks are themed by a sponsor (civil service, banking, safety, legal and so on).

"100 questions over 3 rounds" is read here as 100 in total (for example 40, 30 and 30). If 100 per round was meant, only the round settings change.

## What already exists (verified in the code, 2026-12-21)

| Need | Where | Notes |
|---|---|---|
| Rounds, progression, individual and school ranking, frozen papers, server timer | `docs/interschool/DESIGN.md` | One paper per round, shuffled per sitting, no key sent before finalisation |
| Free to the learner | `funding` = `SPONSORED`, with quotations and invoices | The sponsor pays; publication needs paid, credit or waived invoices covering capacity |
| Source of each sign-up | `source` on registrations (`LINK`, `QR`, `WHATSAPP`, `SOCIAL`, `SPONSOR`, `SCHOOL`) and `interschool_track` page views | Already counted and returned to the organiser |
| Public page, preview card, printable flyer | `/inter-school`, `/inter-school/[slug]`, `/inter-school/[slug]/flyer` | Behind `flags.interschool_public` |
| Individual entry without a school | `entry_mode` = `INDIVIDUAL`, open competitions only | Cannot take part in fixture rounds (not needed here) |
| Copy a competition | `interschool_duplicate` | Clears dates, approval and funding |

Correction to an earlier note: the inter-school engine does **not** count a join against the free practice allowance. That rule belongs to the older Challenges and Competitions engine. Sponsored weekly events on this engine need no change for it.

## What was missing

1. **A weekly repeat.** Every week had to be built by hand. Slice 1 adds it (below).
2. **Questions repeating across weeks.** The engine never repeats a question inside one division, but a new week drew from the whole pool again. Slice 2 adds it (below).
3. **A prize ledger.** Prizes were free text on the competition, with no record of who won, who was verified, and what was paid. Slice 3 adds it (below).
4. **Round timing.** Reminders run from a daily schedule and only on Production. A round that opens at a set hour, and automatic closing of a round, need a finer schedule. Slice 4.
5. **Registration speed.** Registrations for one competition are processed one at a time. A viral post can queue sign-ups. It needs a measured load test on Preview before launch, and may need one competition per division.
6. **Under-13 learners** cannot take part unless `interschool.allow_managed_learners` is turned on (owner decision).

## Slice 1: weekly series (this branch)

Migration `20261221010000_interschool_series.sql`, rollback `supabase/rollback/interschool_series.sql`, tests `lib/core/interschool-series-sql.test.ts` (isolated PostgreSQL).

- Switch: `flags.interschool_series`, off. It also needs `flags.interschool`.
- A **series** names one existing competition as its template. The template is week one.
- `interschool_series_create_instance(series, starts_at)` makes the next week. It calls `interschool_duplicate`, then moves every date by the same amount (registration, competition and every round). Divisions, rounds, sections, scoring and prize text are copied.
- A copy is always a **draft, unapproved and unfunded**. A sponsored week needs its own paid invoice and its own approval before it can be published. Nothing is published, approved, paid or announced by this code.
- Asking for the same start twice returns the first copy. At most 8 unpublished weeks may exist at once.
- Only the owner of the series or a QuizBox administrator may use it, and only if they may manage the template.
- The paper is frozen at publication, so each week gets its own questions.

Not in slice 1: screens, an automatic schedule, cross-week question exclusion (slice 2, below), prizes.

## Slice 2: no repeated questions across weeks (this branch)

Migration `20261222010000_interschool_series_fresh.sql`, rollback `supabase/rollback/interschool_series_fresh.sql`, tests `lib/core/interschool-series-fresh-sql.test.ts` (isolated PostgreSQL). Builds on slice 1, which is merged.

- Switch: `flags.interschool_series_fresh`, off. It needs `flags.interschool_series`.
- **Off, or a competition that is not in a series:** `freeze_paper` draws exactly as before. A test proves two weeks of a series can share questions while it is off, and that ordinary competitions are untouched with it on.
- **On, for a paper in a series:** it first draws only questions that no other week of that series has used, at any level or division. Weeks are compared in both directions, so freezing week 3 before week 2 is still safe.
- **If the bank is too small:** it fills the rest with the questions whose last use is oldest, and stores the number on the paper (`papers.series_repeats`). The week is published instead of failing, and `interschool_series_usage(series)` shows the owner questions and repeats for each week. A rising repeat count means the bank needs more questions for that level and subject.
- The older rule stays: a question is never used twice inside one division.
- Two weeks of a series frozen at the same moment take a lock on the series, so they cannot both pick the same unused questions.
- Rollback order: roll back slice 2 before slice 1, because the new `freeze_paper` reads the series tables. The rollback puts back the original `freeze_paper`.

Limit: "used" means frozen into a paper. A week that was frozen and later cancelled still counts as used.

## Slice 3: prize ledger (this branch)

Migration `20261223010000_interschool_prizes.sql`, rollback `supabase/rollback/interschool_prizes.sql`, tests `lib/core/interschool-prizes-sql.test.ts` (isolated PostgreSQL). It does not depend on slices 1 and 2.

**It is a record and a control, not a payment system. It never moves money.** A person pays or delivers each prize outside QuizBox (for example by mobile money) and then records the reference.

- Switches, both off: `flags.interschool_prizes`, and the setting `interschool.cash_prizes_allowed`. The second is the owner's recorded decision on real-cash prizes. Leave it off until counsel has confirmed what Ghana's rules require. This is not a legal opinion. Airtime and goods prizes do not need it.
- **Prize rules** (`interschool_prize_rules_set`): what each rank (1 to 10) wins, as cash, airtime or goods. The organiser or an administrator sets them. They are locked once winners exist. `interschool_prize_rules_copy` copies them to the next week of a series.
- **Winners** (`interschool_prizes_generate`, administrators only): created from the final round's results of a COMPLETED competition with no open dispute. Run again, it creates nothing new. A rank that was voided is not issued again. **A tie at a prized rank is refused**, so a person settles it; the code does not guess. A sponsored competition needs its invoice cleared before cash winners are created. Amounts and wording are copied from the rule at that moment.
- **Managed (under 13) learners**: the prize is held as GUARDIAN_REQUIRED. An administrator checks with the guardian and lifts the hold.
- **Claim** (`interschool_prize_claim`): only the winner, with a full name and a Ghana mobile number (024, 054, 055 and so on; `+233` is accepted). The code flags a name that does not match the profile. The winner can correct the details until an administrator verifies them.
- **Verify, approve, pay**: an administrator verifies who the winner is, with a note (a fuller note if the name does not match). A **different** administrator approves; the same person cannot do both. Only then can a payment reference be recorded. A reference can be used once. A paid prize is final.
- **Hold, release, void** with a reason. Everything is written to an append-only history (`prize_events`) and to the audit log.
- **Privacy**: phone numbers live in the private schema. Only the winner and administrators see them. An organiser sees names (short names for managed learners), ranks and status.
- Needs at least two administrator accounts to complete a prize.

What this does not do: it cannot prove that a sponsor paid the prize money (it only requires the invoice to be cleared for cash), it does not send money. Its screens are in slice 5, below.

## Slice 5, first part: organiser and winner screens

No migration. Each screen stays hidden until its switch is on; the database still checks every action.

| Screen | Who | Switch |
|---|---|---|
| Inter-school, Organise, **Weekly series** (`/interschool/series`): start a series, make the next week, pause or end, see question use, copy prizes to a later week | organiser, administrator | `flags.interschool_series` |
| A competition's **Prizes** tab: prize rules, create winners, verify, approve, record payment, hold, cancel | organiser (rules and status), administrator (the rest, and payee details) | `flags.interschool_prizes` |
| **My prizes** (`/interschool/prizes`): claim with a name and Ghana mobile number, follow the status | the winner | `flags.interschool_prizes` |

The screens were looked at in a browser with made-up data at phone and desktop width. They have not been used against a database with these migrations applied, so no action on them has been run end to end.

## Recommended weekly rhythm (all times GMT, which is Ghana time all year)

| Day | What happens |
|---|---|
| Monday | The week is copied from the template, dates checked, sponsor invoice paid, approval, publish. Registration opens. |
| Monday to Friday | Social posts. The school sign-up ladder is public. |
| Friday | Reminder. |
| Saturday | Round 1, for everyone registered. |
| Sunday | Round 2 (qualifiers), then Round 3 final. |
| Next Monday | Results finalised, winners verified, prizes paid, share cards sent. |

## Slices still to build, each its own pull request, each behind a flag

2. ~~No repeats across weeks.~~ Built (slice 2, above).
3. ~~Prize ledger.~~ Built (slice 3, above). Cash prizes stay blocked until the owner records a legal decision (see below).
4. **Schedule.** A finer cron for round opening, reminders and finalisation, with a manual override for admins.
5. **Screens.** Partly built (below). Still to build: the weekly "what is on" public page and the share card with the school's rank, which need a new database read.
6. **Professional tracks.** Civil service, banking, safety and legal sponsors, using the sponsor document engine once it is release-ready. Adult audience, separate from the school ladder.

## Decisions for the owner

1. **Cash prizes.** `docs/quizbox-transformation/06_MONETISATION_AND_REWARDS_POLICY.md` section 6 keeps real-cash prizes off until counsel confirms what Ghana's rules require. This is not a legal opinion. Counsel should be asked about gaming and competition law, data protection for minors, and paying prizes to minors (a guardian). Free entry, a skill test and a sponsor-funded prize are facts counsel will want.
2. **Budget.** GH¢350 a week for each division. Covering every level and subject at once multiplies it. A rotating weekly spotlight keeps it affordable.
3. **Weekly approval.** A sponsored week needs administrator approval every time. If that is too slow, a series-level approval can be added; it is deliberately not part of slice 1.
4. **Under-13 learners** (above).
5. **Sign-up friction.** Joining needs an account. Check whether phone or WhatsApp sign-up exists, because many students have no email.

## Pilot before building more

Run one manual week with the existing engine: one level, one sponsor, no cash prize (a goods or airtime prize if counsel prefers), flags on in Preview only. Measure sign-ups by source, how many finish Round 1, and how many go on to practise. Use that to decide how much of slices 2 to 6 is worth building.

## What has not been verified

- All tests run on an isolated PostgreSQL with stand-ins for accounts, the curriculum and the question bank. Integration with the real versions is not proven.
- The screens have been looked at with made-up data only (see slice 5). No screen has been used against a real database.
- Nothing is applied to Preview or Production. The owner applies migrations, Preview first.
