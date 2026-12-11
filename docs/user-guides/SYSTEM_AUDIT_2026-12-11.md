# QuizBox system audit for the user guides, 2026-12-11

Source: `origin/main` at `c02f7c6c` (after #240).

**How far this can be trusted.** It comes from reading the code and the migrations, and from a local build whose database was a stand-in with made-up data. Nothing was checked on Preview or Production, no real account was used, and no payment, email or sign-up was carried out. "Off" below means the value the migrations seed; the value on Preview or Production may differ (look in Admin, Feature switches).

## 1. What each person can do

Menus are in `components/AppShell.tsx`; which role may open which address is in `lib/nav/role-routes.ts`.

| Person | Open without any switch | Behind a switch (seeded off) |
|---|---|---|
| Visitor | Home, pricing, schools, teachers, parents, sponsors, contact, policies, blog, Help, open challenges and competitions | Public inter-school pages, public League leaderboard and badge check, careers (see 3) |
| Learner | Home, My Learning Plan, Practise, My Classes, Compete, Challenges, My challenges, Create and share, Progress, Tests & Practice, Notifications, Unfinished work, Subscribe, Account, Support, Help | Marketplace buying, Inter-school, mock exam sittings, every League screen (trophies, passport, insights, review, certificates) |
| Teacher | Dashboard, Schedule classwork, Classes, Young learners, Assignments (also by topic), Gradebook, Question Banks, Practise questions, Challenges, Competitions | Repeat assignments, mock exams, selling on the Marketplace, profile editing, cash reward promises, Inter-school, League roster and insights, Family |
| School leader | School overview, classes, teachers, learners, performance (needs staff to attach the person to the school) | League school insights, inter-school registration |
| Parent or guardian, sponsor | Dashboard, Challenges, Competitions, verification, reviewer work where appointed | Family workspace (add or link children, give work, pay), mock exams, Marketplace, Inter-school sponsorship. Parent view: see 3 |
| Platform staff | Admin areas for markets, curriculum, question loading and quality, pricing, payments, refunds, payouts, access, staff, schools, families, support, help, policies, posts, competitions, reviewers | Affiliates, staff access, partner gateway, social channels, inter-school oversight, all League consoles |

The full list of switches, with what each does, is `lib/admin/feature-switches.ts` (shown in Admin, Feature switches). The migrations seed every one off except `flags.sponsor_consent_required` (on, a safety rule) and `flags.scheduled_assignments` (see 3).

## 2. The Help centre as it was

- One table, `public.help_articles`, read through `qb_help_list`, `qb_help_get` and `qb_help_search`; shown at `/help` (website) and `/guides` (signed in); edited in Admin, Help guides.
- Audiences: everyone, student, teacher, school, sponsor. There is no separate parent audience; parent guides are filed under sponsor.
- No administrator guides, no pictures, and no single starting page per kind of user.
- Several guides named menu items that the screens no longer use (for example "Assignments" for the learner menu item now called **My Classes**).

## 3. Incomplete or broken, found while writing

Not fixed here (this change is documentation and Help only). Each is a follow-up for the owner to decide.

1. **The Parent view cannot be reached from the screens.** `qb_guardian_children` returns only `guardian` links that are active. "Request guardian link" creates a link waiting for verification, and the only function that activates it (`qb_relationship_decide`, wrapped as `decideRelationship` in `lib/api/core.ts`) is called by no screen. The Family workspace creates `parent` and `sponsor` links, never `guardian`. So `/parent`, `/parent/schedule` and the parent League pages show no child. The two guides for them are saved as drafts.
2. **`flags.scheduled_assignments` changes nothing.** It is seeded on and no screen or function reads it.
3. **`flags.offline_learning` changes nothing** (the switch screen already says so).
4. **`flags.careers` has no page.** The switch describes a public careers page and job applications; no such route exists in `app/`.
5. The new Help article design (`flags.design_v02_help`) shows the words "Updated [date]" literally (`components/help/PublicHelpArticle.tsx`).
6. League screens still say the badge artwork is a design preview.
7. The sponsor dashboard says the sponsor workspace "is being prepared and is not open yet", while `/sponsor/workspace` exists, asks for raw user and institution identifiers and marks some options as not yet supported.
8. Several administrator and League forms ask for raw database identifiers, which an ordinary administrator will not have to hand.
9. No menu link was found to `/affiliate` or `/admin/certificates/fixtures`; people need the address.
10. A school leader cannot add themselves to a school; someone at QuizBox or the school has to.
11. Small display fault on the teacher Classes list: the class status and "Join code" run together ("activeJoin code:"), visible in the picture.

## 4. What this change does with it

- 42 new guides and 10 rewritten ones, with a starting page for each kind of user: learners, parents and guardians, teachers, school leaders, sponsors and platform administrators. 6 further guides gain a picture.
- Guides for live features are published. Guides for switched-off features are **drafts**: publish each one in Admin, Help guides when its switch goes on.
- Administrator guides are given only to support staff, and only when `flags.help_admin_guides` is on.
- A guide an administrator has already edited is never overwritten, so it may keep old wording.

The index is [index.md](index.md).

## 5. Not covered, or not verified

- No guide walks through the screens of a payment provider, an email or a text message.
- Pictures are of a few main screens only, at desktop width, with made-up data. Phone-width pictures were not made. Administrator guides have none: picture files can be opened by anyone who knows the address.
- Steps for switched-off features come from the code; those screens were not all opened.
- Reviewer (subject expert) work is covered from the administrator's side and by the existing "Check questions before learners see them" guide, not by a full reviewer manual.
- Two limits of the staff guides: the older Help home's search box (used when the new Help design is off) goes through the public search and does not return them, and linking a help video to a staff guide would show that guide's title with the video.
