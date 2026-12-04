# Phase 01 design and report, slice A: hierarchy foundation

Status: **In progress.** Slice A builds the structures and the rules. Slice B (section 7) adds the backfill of existing learners, as code and tests only. The screens are not built and nothing has been run against real data, so **no real learner has an enrolment yet** and the Phase 01 acceptance statement is not yet met in practice.

Migration: `supabase/migrations/20261204100000_league_hierarchy_foundation.sql`. Rollback: `supabase/rollback/league_hierarchy_foundation.sql`. Test: `lib/core/league-hierarchy-sql.test.ts`. Flag: `flags.league_hierarchy` (default off).

## 1. What it adds

All new objects live in a private schema `quizbox_league`. Browsers cannot read any table; they call `public.league_*` functions only. **No existing table, function or policy is changed** (the test compares the whole `public` schema shape and policies before and after).

| Object | Purpose | Plan reference |
|---|---|---|
| `regions`, `districts` | Region and district entities per market, replacing free text as the key for ranking and isolation | §5, OD-06 |
| `institution_geo` | One row per school: market, region, district, and whether it was set by an administrator or derived from text | §5 |
| `academic_periods` | Academic year and term per market, non-overlapping | §5 (academic year, term) |
| `learner_enrolments` | A learner's school, class, level and section for a date range `[valid_from, valid_to)`, with a verification status and source | §5 (historical traceability), Phase 01 acceptance |

Rules enforced in the database:

- **One cohort at any date.** Two enrolments of one learner can never overlap (trigger `LG_ENROLMENT_OVERLAP`); only one can be current.
- **History is never rewritten.** A row can be closed once (end date and reason) and never edited or deleted, even by the database owner (`LG_HISTORY_IMMUTABLE`). A wrong entry is ended as `CORRECTION` and entered again.
- **An unproven school is never shown as verified.** `verification` is `VERIFIED` only when the learner is an active student member of that school; otherwise `SELF_DECLARED` (or `RECONSTRUCTED` for backfilled guesses). A `VERIFIED` row must name a school (check constraint).
- **Transfers and promotions close the old row** instead of changing it, so results stay with the school and level where they were earned.

## 2. Functions and who may call them

All are `security definer`, pin `search_path`, check the flag first, are revoked from `public` and `anon`, and granted to `authenticated` only. Every write adds an audit-log entry.

| Function | Allowed callers |
|---|---|
| `league_region_create`, `league_district_create`, `league_geo_set`, `league_geo_preview`, `league_geo_apply`, `league_period_create` | Administrators only (`public.qb_challenge_admin()`) |
| `league_regions`, `league_periods` (read) | Administrators, and users with an active membership of that market. Anyone else gets `LG_MARKET_FORBIDDEN` |
| `league_enrol` | Administrators; verified staff of the school, and only for that school's active student members |
| `league_transfer` | Administrators; verified staff of the **receiving** school, whose student member the learner must already be. The old school's staff cannot push a learner out |
| `league_promote`, `league_end_enrolment` | Administrators; verified staff of the learner's current school |
| `league_cohort_at`, `league_enrolment_history` | The learner; an administrator; a guardian with a consented, in-window `can_view_progress` link. **School staff see only rows of their own school.** A stranger gets null or empty, so existence is not leaked |

`league_cohort_at` returns the market, region, district, school, class, level, section, verification and a `cohort_key` (`market:school:level:year-term`).

## 3. Mapping the plan's Phase 01 tests to the test file

| Plan test | Covered by |
|---|---|
| Create and retrieve authorised market records | "markets, regions and districts" |
| Correct regional and school associations | "associates a school...", "maps free-text regions..." |
| Confirm class membership | "checks the class belongs to the school and level" |
| Historical affiliation preservation | "keeps the old school's history..." and "never rewrites or deletes history" |
| Grade progression | "promotes to a later level..." |
| Market isolation | region and period reads across markets; market mismatch on enrolment |
| Unauthorised membership changes rejected | enrolment, transfer, promote and end tests (other school's staff, learner, guardian, anonymous) |
| Flag off changes nothing | "switched off" (public schema shape and policies unchanged; all calls refused) |
| Rollback | "rolls back to the original shape and can be applied again" |

20 tests, all passing on isolated PostgreSQL (PGlite). Run the whole file with `npx vitest run lib/core/league-hierarchy-sql.test.ts`.

## 4. Assumptions taken as defaults (owner can overrule in review)

| ID | Assumption | Source |
|---|---|---|
| A-1 | New League tables go in a private schema reached through functions (OD-05 recommendation) | `DECISION_REGISTER.md` |
| A-2 | Regions and districts become entities seeded from school text, reviewed by the owner before apply (OD-06 recommendation). `league_geo_preview` shows what would be created; `league_geo_apply` needs `p_confirm = true` and never overwrites an administrator's mapping | `DECISION_REGISTER.md` |
| A-3 | Only platform administrators write reference data. Market-scoped administrator roles (`quizbox_market.market_allowed`) are **not** used yet because that helper could not be tested against its real definition | audit 4.4 |
| A-4 | `student_profiles.institution_id`, `class_memberships` and `student_level_history` are left alone. League enrolments are a **second record** until slice B reconciles them (risk R-21) | additive rule |
| A-5 | One enrolment per learner at a time (school plus class plus level). Concurrent membership of two schools is not modelled | simplest unambiguous cohort |
| A-6 | Competition season (plan §5) is not modelled here; it belongs with the ranking phase | scope |
| A-7 | Verification is derived from active student membership of the school, using the existing `institution_memberships` | existing data |

## 5. Not built in this slice

- **Backfill (migration M2):** built in slice B, see section 7 (not yet run on real data).
- **A decision on which record is authoritative** (`student_profiles` or the current enrolment). Slice B only reports where they disagree.
- **Screens** for administrators (reference data, mapping review) and school staff (enrolment and promotion).
- **Section as its own entity** (only a label on the enrolment today).
- **Wiring** of the existing promotion and class-join flows: built in slice C, see section 8 (not yet run on real data).

## 6. What was and was not verified

Verified: the migration applies and re-applies on isolated PostgreSQL; the 20 tests above; the rollback restores the original `public` shape; the release-kit parts for the migration are within the size limit (see `TEST_REGISTER.md`).

**Not verified:**
- Against the real schema. The test uses stand-ins for `markets`, `academic_levels`, `institutions`, `institution_memberships`, `classes`, `user_market_memberships`, `account_relationships`, `profiles` and the `quizbox_core` helpers, as the migration chain does not create every dependency (audit 4.4). Column names were taken from migrations; the real `markets`, `academic_levels` and `classes` definitions should be compared before applying.
- On Preview or Production: the owner applies it (Preview first, then the fingerprint comparison). Not applied by the agent.
- Query performance on real volumes; the indexes are proportionate guesses.
- Any screen (none exists).
- The docs were not re-run through CI at the time of writing; see the pull request.

## 7. Slice B: backfill of existing learners

Migration: `supabase/migrations/20261204110000_league_enrolment_backfill.sql`. Rollback: `supabase/rollback/league_enrolment_backfill.sql`. Test: `lib/core/league-backfill-sql.test.ts` (10 tests). Same flag as slice A.

### 7.1 What it adds

| Object | Purpose |
|---|---|
| `learner_enrolments.basis` (nullable) | Where a backfilled row's start date came from: `LEVEL_HISTORY`, `CLASS_JOIN` or `PROFILE_CREATED`. Null for rows entered by a person |
| `league_backfill_preview(market)` | Dry run, administrators only. Changes nothing. Counts what would be created, what would be skipped and why, and which rules were applied |
| `league_backfill_apply(market, confirm, limit)` | Administrators only. Needs `confirm = true`. Writes up to `limit` learners (default 500, at most 5000); run again until `remaining` is 0. Each batch is audited |
| `league_reconcile_report(market)` | Administrators only. Counts (and up to 20 example ids) where the current enrolment and the student profile disagree: `school_differs`, `level_differs`, `profile_inactive`. Changes nothing |

### 7.2 What it decides for each active student with no enrolment

| Item | Rule (first match wins) |
|---|---|
| School | `student_profiles.institution_id`; else the institution linked to the school the student picked in the directory (`school_directory.institution_id`); else the institution of the student's active class (flag `SCHOOL_FROM_CLASS`); else none (flag `NO_SCHOOL`) |
| Class | The most recently joined active class, **kept only if** it belongs to the chosen school and, when it has a grade, matches the level. Otherwise dropped (`CLASS_OTHER_SCHOOL`, `CLASS_LEVEL_MISMATCH`). Several active classes: newest kept (`MULTIPLE_CLASSES`) |
| Level | `grade_code`, else the legacy `grade`; legacy `B10` means `SHS1`; must exist and be active in `academic_levels`, otherwise **skipped** (`LEVEL_UNKNOWN`) |
| Market | The market of the school's geography mapping (slice A), else the profile's primary or default market, else the only active market membership. None: **skipped** (`MARKET_UNKNOWN`). School and profile name different markets: **skipped** (`MARKET_CONFLICT`) |
| Start date | The latest promotion into the current level in `student_level_history`, else the date the class was joined, else the date the profile was created; never later than today |
| Verification, source | Always `RECONSTRUCTED` and `BACKFILL` (decision C-11) |

Never touched: learners who already have any enrolment; archived, erased and inactive profiles. A skipped learner stays without an enrolment and is reported, not guessed. Re-running only adds learners not yet enrolled.

### 7.3 Order of use (owner, on Preview first)

1. Apply slice A, then slice B.
2. Turn on `flags.league_hierarchy` on Preview only.
3. Review and apply the region and district mapping (`league_geo_preview`, `league_geo_apply`). The backfill takes the market from this mapping, so run it first.
4. Run `league_backfill_preview` per market and read the counts, especially `skipped` and `by_flag`.
5. Run `league_backfill_apply` per market in batches, then `league_reconcile_report`.
6. Compare the fingerprint, as for any release.

### 7.4 Findings that shaped it

- QuizBox has **three notions of a school**: `institutions` (schools running classes and competitions), `school_directory` (the list students pick from, linked to an institution only "later, when a school is actually used") and free text (`school_name`). A student who picked a directory school with no institution link gets an enrolment with **no school** (flag `NO_SCHOOL`); League rankings by school will not include them until the link exists. The preview shows how many.
- `institution_id` can be null on a student while their class has one; that case is flagged, not silently trusted.

### 7.5 Not built or not verified in slice B

- **Not run on any real data.** The test uses stand-in tables with only the columns the migration reads, so real-data behaviour (volume, odd values in `grade`, `grade_code`, `status`) is unproven. The preview exists so the owner can see the effect before anything is written.
- Query cost of the plan function on real volumes is unmeasured (it is evaluated twice per batch).
- The **authoritative record** is not chosen and nothing is wired to keep the two in step: after the backfill, a promotion or class change through the existing flows does not update the enrolment yet (risk R-21 stays open).
- No screen. Enrolments are still readable only through the slice A functions.
- Managed learners (children set up by a guardian) are included like any active student; whether they should appear in League data at all is a privacy question for the owner.
- Undoing a backfill is deliberately manual (see the rollback file): history is not deleted by a function.

## 8. Slice C: enrolments follow the existing flows

Migration: `supabase/migrations/20261204120000_league_enrolment_sync.sql`. Rollback: `supabase/rollback/league_enrolment_sync.sql`. Test: `lib/core/league-sync-sql.test.ts` (15 tests). New flag: `flags.league_enrolment_sync` (default off; also needs `flags.league_hierarchy`).

### 8.1 How it is wired, and why not by editing the flows

Reading the migrations showed there is **no promotion function**: nothing writes `student_level_history` (the backfill only reads it). A level changes through the profile edit function and registration functions that write `student_profiles.grade_code`. A class is joined or left through about ten different functions that write `class_memberships` (join by code, teacher transfer, school transfer, managed learner creation and deactivation, family assignments, erasure). Editing each would be invasive and easy to miss.

So the migration adds two **deferred constraint triggers**, on `public.student_profiles` (insert, and update of grade, grade code, school, directory school, status, archived, erased) and on `public.class_memberships` (insert, delete, update of class and status). Each calls one private function, `quizbox_league.sync_learner`, which compares what the data now says (the same derivation as the backfill, now shared as `derive_cohort`) with the learner's current enrolment and acts.

### 8.2 What the sync does

| Situation | Result |
|---|---|
| No enrolment yet and the learner can be placed | Opens one from today, source `SYNC`; `VERIFIED` only if the school holds them as an active student, else `SELF_DECLARED` |
| School changed | Closes the current row `TRANSFER`, opens a new one (source `TRANSFER`) |
| Level went up in the same school | Closes `PROMOTION`, opens a new one (source `PROMOTION`). A move down is closed as `CORRECTION` |
| Only the class changed | Closes `CLASS_CHANGE`, opens a new one |
| Profile no longer active, archived or erased | Closes `WITHDRAWN`. If it becomes active again, a new row opens |
| Level or market cannot be determined, or school and profile disagree on market | Left exactly as it is; shown by `league_reconcile_report` |
| Nothing that matters changed | Nothing |

- **Effective date.** A change takes effect today. If the current row itself started today, the change takes effect the day after, because a row cannot be empty and history is never edited. Until then the earlier cohort answers `league_cohort_at`.
- **One row per transaction.** The triggers are deferred, so a learner registered and placed in a class in one transaction gets one row, not two.
- **It cannot break the existing write.** Any failure inside the sync is caught; the audit log gets `league.sync_failed` with the SQL state and a short message, and the original write succeeds. A failed sync leaves the enrolment as it was; `league_sync_learner(learner)` (administrators only) repairs one learner.
- **Switch off:** one flag. With the flag off the trigger returns before doing any work.

### 8.3 A hazard found and fixed in slice A

The enrolment table referenced `profiles(id)` with no delete rule, and a trigger blocked every delete. The app deletes the auth user to undo a half-created learner (`app/api/teacher/learners/route.ts`, `app/api/family/children/route.ts`). With the sync on, a learner is enrolled at registration, so that undo would have failed and left a half-created account. Now the learner foreign key cascades and the guard allows a delete only when the learner's profile row no longer exists. Rows of a learner who still exists remain undeletable and uneditable, even by the database owner. The tests cover both directions.

### 8.4 Not built or not verified in slice C

- **Not run with the real writer functions or real data.** The test makes the same kinds of writes to stand-in tables. The real functions, their other triggers and RLS interplay are unproven.
- **Cost.** The trigger runs per changed row at commit; bulk paths are unmeasured (risk R-23). Turn it on in Preview first.
- **Market changes** (a learner's primary market changed on `profiles`) do not trigger a sync; `league_reconcile_report` is the check.
- **School and class changes made while the flag is off** are not replayed; run the backfill preview and reconcile report, or `league_sync_learner`, after turning it on.
- **Same-day changes** take effect the next day (8.2).
- **Authoritative record** still undecided; both records are kept in step but neither is declared the source (R-21 stays open).
- **Classes and institutions** are still restrict-referenced by enrolments (R-22).
- No screen.

## 9. Screens, part 1: administrator setup page

Route `/admin/league` ("Academic League setup"). Files: `app/(app)/admin/league/page.tsx` (state), `components/league/LeagueCards.tsx` (four cards that only show what they are given), `lib/api/league.ts` (browser calls), `lib/league/text.ts` (plain words). The menu entry sits under "Markets & organizations" and appears only when `flags.league_hierarchy` is on (`league_hierarchy` was added to the browser flag list in `lib/core/config.ts`). **No database change.**

### 9.1 What it lets an administrator do

| Card | Uses | Notes |
|---|---|---|
| Regions and districts | `league_regions`, `league_region_create`, `league_district_create` | Lists and adds. Names are matched without regard to spacing or capitals |
| Link schools to regions and districts | `league_geo_preview`, `league_geo_apply` | "Check" first; shows how many schools, the regions found and how many spellings were typed for each. States the market every school will be linked to; the button stays off until the box is ticked |
| Academic years and terms | `league_periods`, `league_period_create` | Year as 2026/2027; overlap is refused by the database and explained |
| Existing learners | `league_backfill_preview`, `league_backfill_apply`, `league_reconcile_report` | The summary sentence, the reasons learners are left out with what to do, the start-date basis and notes, a batch button (500 at a time, "run again" until none remain) and the comparison with student profiles |

A market selector (from the markets table) scopes every card. When the League flag is off the page says so and links to Features, instead of showing an error.

### 9.2 Rules the screen follows

- Nothing is decided in the browser: every action is a database function that checks the person and the flag.
- No database code, constraint name or raw message is shown; each is turned into a sentence, and a test fails if the database starts producing a reason, note or difference the screen has no words for.
- Every write that changes many records (linking schools, creating enrolments) is a check, then a read of the counts, then a confirmation, then the action. Nothing is applied on page load.

### 9.3 Not built, and what was not verified

- **School-staff screens** (enrol, promote, transfer, end an enrolment): built in section 10. They needed a read function listing a school's learners with their current enrolment, which does not exist: school staff cannot see learner ids today. That is a small migration plus screens and is the next piece.
- **Per-school linking** (`league_geo_set`) has no screen. A school linked to the wrong market (risk R-24) cannot yet be corrected from the page.
- **Region or district editing and retiring**, and editing a term, are not offered (the database has no such functions yet).
- **Not run against a real database from the browser.** The page was looked at once with sample data in the browser pane (desktop width, outside the application shell, so the menu, mobile layout and the real table styling were not checked). Clicks through to the functions are covered only by tests of the calls and of the cards, not by an end-to-end run.
- The administrator-only functions accept `qb_challenge_admin()` administrators; the page is reachable by any admin account (the database refuses the rest), and no finer split (for example market-scoped administrators) exists yet (assumption A-3).

## 10. Slice D: school-staff roster and screens

Migration: `supabase/migrations/20261204130000_league_school_roster.sql` (two read functions, no table or data change). Rollback: `supabase/rollback/league_school_roster.sql`. Tests: `lib/core/league-roster-sql.test.ts` (19, isolated PostgreSQL), `lib/league/roster.test.ts`, `components/league/RosterCards.test.tsx`, and additions to `lib/league/league.test.ts` and `lib/nav/role-routes.test.ts`. Same flag as slice A (`flags.league_hierarchy`); no new flag.

### 10.1 The two functions
- `league_my_schools()`: the schools whose roster the caller may manage. Verified school staff (an active teacher, administrator or owner membership of a verified, active school) get their own schools; a QuizBox administrator gets every school already linked to a market (marked `is_staff: false` unless they are also staff). At most 500.
- `league_school_roster(school, limit, offset)`: the learners of one school with the current enrolment of each, the school's active classes and the active levels. Caller must be staff of that school or an administrator (anyone else gets `LG_NOT_AUTHORISED`, whether or not the school exists). Limit 1 to 500, offset 0 or more (`LG_LIMIT_INVALID`).
- **Who is on the roster:** every active student member of the school, plus anyone whose current enrolment is at the school (for example a member who has since left, so staff can end it). Counts are for the whole school, not the page.
- **Status of each learner:** `ENROLLED` (current enrolment here), `NOT_ENROLLED` (member, no enrolment; a level suggested from the student profile is returned), `ELSEWHERE` (member whose current enrolment is at another school; **no detail of that school is returned**).
- Read-only: nothing is written, not even an audit row (like the other read functions). Learner names come from `profiles.full_name`; no email address is returned.

### 10.2 The screen
Route `/league/roster` ("Academic League roster"; `app/(app)/league/roster/page.tsx`, state in `components/league/RosterScreen.tsx`, cards in `components/league/RosterCards.tsx`, rules in `lib/league/roster.ts`). `/league` was added to the pages every role may open (`lib/nav/role-routes.ts`) because the people who may use it are decided by the database, not by the profile role. Menu entry "Academic League roster" for teachers (Teaching), the school area and administrators, shown only when `flags.league_hierarchy` is on.

Pick a school (remembered for the session), search or filter the list, tick learners, choose one action and fill the small form:

| Action | Applies to | Calls | Notes |
|---|---|---|---|
| Enrol | Not enrolled | `league_enrol` | Level (starts at the level most ticked learners have on their profile), optional class for that level, section, start date |
| Promote | Enrolled | `league_promote` | Target level; learners already at or above it are left out and listed |
| Transfer here | Enrolled elsewhere | `league_transfer` | Optional level, class, section, date |
| End enrolment | Enrolled | `league_end_enrolment` | "Left the school" or "Entered by mistake" (the two reasons the database accepts) |

- The screen tells staff, before they press the button, how many ticked learners the action applies to and who is left out and why. The button stays off until what is missing is filled in. Ending an enrolment, or changing more than one learner, needs a tick on "I have checked the list".
- **A batch is not one transaction.** Learners are changed one at a time, each in its own database call, so a failure stops nobody else. The result sentence says how many were changed and names the ones that were not (first three, then a count). Run it again for the rest. This is deliberate: one bad learner must not undo forty good changes, and every change is audited on its own.
- Staff cannot choose how an enrolment is proven: the database sets it (VERIFIED only when the school holds the learner as an active student). Dates are optional; empty means today.
- No database code is shown. A test fails if any `LG_` code raised by the three migrations has no sentence.

### 10.3 Not built, and what was not verified
- **Interaction with the sync (risk R-25).** While `flags.league_enrolment_sync` is on, a change made here that disagrees with the learner's profile or class can be replaced by the next profile or class change for that learner, because the sync rebuilds the cohort from the profile. Nothing here writes back to `student_profiles`. Until the authoritative record is decided (R-21), keep the sync flag off when using these screens, or accept that staff changes may be overwritten. The screen says so in one sentence.
- No per-learner history view, no bulk upload, no editing of an ended enrolment (by design), no "unknown school" handling for learners with no school.
- A teacher who is not a school administrator can manage the roster of a verified school they teach at, because slice A's rule lets verified teachers do so. Whether that is too wide is an owner decision.
- Not run against a real database from the browser. The SQL ran on isolated PostgreSQL with stand-in tables; the screen was rendered in tests and (see the pull request) looked at once with sample data.
