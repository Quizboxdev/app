# Academic League, Phase 01 (hierarchy, enrolments, roster screens)

Four migrations, built in four slices. They ship **off**: every `league_*` function refuses with `QB_FEATURE_DISABLED` and the League pages and menu entries stay hidden until the flags below are set to `true`. Nothing in the existing tables, functions or policies is changed. **Apply to Preview first, check, then Production.** Agents do not apply migrations; the owner does (see `AGENTS.md`, section 5).

| Order | Migration | Release-kit parts | What it adds |
|---|---|---|---|
| 1 | `20261204100000_league_hierarchy_foundation` | p1 to p5 | Private schema `quizbox_league`: regions, districts, school-to-region mapping, academic periods, learner enrolments (append-only); the administrator functions; flag `flags.league_hierarchy` (false) |
| 2 | `20261204110000_league_enrolment_backfill` | p1, p2 | Dry-run, batched apply and reconcile report for enrolments built from existing learner data |
| 3 | `20261204120000_league_enrolment_sync` | p1 to p3 | Keeps enrolments in step with profile and class changes (triggers); flag `flags.league_enrolment_sync` (false) |
| 4 | `20261204130000_league_school_roster` | p1 | Two read functions for the school-staff roster screen. No table, trigger or policy change |

Apply them in this order. Each later one needs the earlier ones. Design and decisions: `docs/academic-league/PHASE_01_DESIGN.md`, `MIGRATION_REGISTER.md`, `DECISION_REGISTER.md`.

## What was checked before this guide, and what was not

Checked on **Preview** (`fngdtxayfoiffbcbmcum`) on 2026-12-04, by the owner running read-only and rolled-back scripts, with the results read by an agent. Nothing was kept in the database:

- All 12 tables and 4 helper functions the migrations depend on exist on Preview (`profiles`, `institutions`, `institution_memberships`, `class_memberships`, `classes`, `student_profiles`, `academic_levels`, `markets`, `user_market_memberships`, `school_directory`, `student_level_history`, `platform_settings`; `quizbox_core.audit`, `flag`, `relationship_allows`, `public.qb_challenge_admin`).
- The four migrations applied one after another in a single transaction with no error, which was then rolled back. Inside it: 5 tables in `quizbox_league`, 20 `public.league_*` functions, both flags created as `false`, 0 enrolment rows.
- With the flags switched on inside a rolled-back transaction, the administrator and school-staff functions behaved as designed against real Preview tables: enrol, transfer, promote and end an enrolment; the cohort at past dates; the roster (including "enrolled elsewhere"); backfill preview and apply; reconcile report; no-op updates on `student_profiles` and `class_memberships` ran the sync triggers without error. A teacher who is not an administrator could use their own school and was refused for another school, for a learner who is not a member, for a transfer into a school they do not staff, and for the backfill preview. Staff could not choose how a record is proven.

Checked on **Production** (`fmgccmqxfjppqydkhaiu`) on 2026-12-04, read-only (counts and catalog only, no personal data): the League is **not** there yet (no `quizbox_league` schema, no `league_*` function); all 12 dependent tables and 4 helper functions exist; `public.platform_settings` has no League or inter-school flag rows (so both are off); one market, Ghana (active, not a test market). The migrations themselves have **not** been rehearsed on Production, only on Preview.

Production facts to know before applying:
- **No schools yet.** `institutions` and `institution_memberships` are both empty (the `school_directory` has 5,873 entries, but none has been created as a verified institution). The roster screens and any school link have nothing to work with until schools are onboarded, and a backfill would place every learner as `NO_SCHOOL`.
- **The inter-school schema is absent.** Production has no `quizbox_interschool` schema (Preview has). The League does not need it, but anything that stages inter-school competitions does; that is a separate release.
- **Migration history is incomplete here too.** It records 83 migrations, the latest `20261018130000_staff_practice_preview`, so it does not equal the repo.
- Production is on a slightly older Postgres (17.6) than Preview (17.11). The migrations use nothing version-specific.

**Not checked:**
- Preview has no schools (`institutions` was empty), so the roster and enrolment screens were exercised only with throw-away test schools, not real ones.
- No real profile value was changed to watch the sync rebuild a cohort, and the screens have not been looked at in a browser against a real database.
- The release-kit fingerprints `db_fingerprint_A.sql` and `_B.sql` were regenerated on 2026-12-04 and now include the League migrations (`20261204100000` to `20261204140000`, in part B). They sample objects by name only (tables, functions); they do not compare definitions, grants or policies, so use the checks in sections 3 and 5 as well. Migrations that are not applied show `MISSING`, which is expected until you apply them.
- Migration history: Preview records only 12 migrations and does not equal the repo. Do **not** use `supabase db push`. Apply by pasting the parts, as for the other `APPLY_*.md` guides.

## What to expect from the data (read before turning anything on)

On Preview the backfill preview said: 24 active learner profiles, **6** can be enrolled, **18** are skipped as `LEVEL_UNKNOWN`, and all 6 have no school or class (`NO_SCHOOL`). The 18 are Basic 4, 5 and 6 learners (10, 4 and 4): the active `academic_levels` start at B7 (B7 to B9, SHS1 to SHS3), so a primary learner has no level to be enrolled in. Whether the League is for JHS and SHS only, or primary levels are added, is an owner decision.

Production, same test: 54 active learner profiles. 42 sit at a level the League knows (SHS3 16, B7 10, SHS2 6, B8 4, B9 4, SHS1 2) and **12 do not** (Basic 4 six, Basic 5 three, Basic 6 three). With no institutions on Production, every enrolment the backfill creates would have no school.

## 1. Before applying (read-only, owner)

Nothing here changes data. Use your own database password; never paste it into chat.

Which migrations does this project record, and does `quizbox_league` already exist?
```sql
select count(*) as recorded from supabase_migrations.schema_migrations;
select version, name from supabase_migrations.schema_migrations order by version desc limit 8;
select exists (select 1 from pg_namespace where nspname = 'quizbox_league') as league_schema_exists,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'league\_%') as league_functions;
```
Expected on a project where the League has not been applied: `false` and `0`. If either differs, stop and find out why.

Do the League's dependencies exist? (Both projects passed on 2026-12-04; run it again on the day.)
```sql
select t.name, to_regclass('public.' || t.name) is not null as present
from (values ('profiles'),('institutions'),('institution_memberships'),('class_memberships'),('classes'),('student_profiles'),('academic_levels'),
             ('markets'),('user_market_memberships'),('school_directory'),('student_level_history'),('platform_settings')) as t(name) order by 1;
select f.name, exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname = split_part(f.name, '.', 1) and p.proname = split_part(f.name, '.', 2)) as present
from (values ('quizbox_core.audit'),('quizbox_core.flag'),('quizbox_core.relationship_allows'),('public.qb_challenge_admin')) as f(name) order by 1;
```
Every row must say `true`. Anything `false` means the migrations will fail or behave differently from the rehearsal: stop.

Keep a recoverable copy before Production (see `docs/release/production-migration-runbook.md`, section 1). The migrations are additive and the rollbacks below remove only what they add, but a Production backup is the rule.

## 2. Apply (Preview first, then Production)

From the project folder in PowerShell, the copier puts each part on the clipboard in turn. You paste it into the Supabase SQL editor, press Run, then press Enter for the next part:
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204100000,20261204110000,20261204120000,20261204130000
```
Or paste the files by hand, in this order: `docs/release/sql-parts/20261204100000/p1.sql` to `p5.sql`, then `20261204110000/p1.sql` and `p2.sql`, then `20261204120000/p1.sql` to `p3.sql`, then `20261204130000/p1.sql`. Each part is safe to run again. Stop at the first error and tell the agent the exact message; do not continue to the next part.

## 3. Check after applying (read-only)

```sql
select exists (select 1 from pg_namespace where nspname = 'quizbox_league') as league_schema,
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'quizbox_league' and c.relkind = 'r') as league_tables,
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'league\_%') as public_league_functions,
       (select count(*) from quizbox_league.learner_enrolments) as enrolment_rows;
select key, scope_type, value from public.platform_settings where key like 'flags.league%' order by key;
```
Expected: `true`, `5`, `20`, `0`; and two flag rows, `flags.league_enrolment_sync` and `flags.league_hierarchy`, both `false`. (These are the numbers the Preview rehearsal produced.)

Nothing in the League may be callable by a signed-out visitor, and the private tables must not be readable from the browser:
```sql
select p.proname,
       has_function_privilege('anon', p.oid, 'execute') as anon_can_run,
       has_function_privilege('authenticated', p.oid, 'execute') as signed_in_can_run
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'league\_%' order by 1;
select c.relname, has_table_privilege('anon', c.oid, 'select') as anon_select, has_table_privilege('authenticated', c.oid, 'select') as signed_in_select, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'quizbox_league' and c.relkind = 'r' order by 1;
```
Expected: `anon_can_run` false on every function; `signed_in_can_run` true on every function; `anon_select` and `signed_in_select` false and `rls` true on every table. Every function checks the flag and who is calling, so a signed-in person still gets a refusal while the flag is off.

With the flags still off, confirm the site behaves as before: no League menu entry for any role, `/league` and `/admin/league` show nothing usable, and ordinary pages (practice, classes, the admin area) work.

## 4. Turn it on (owner, Preview first)

The two flags appear in **Feature switches** (Super Admin menu, `/admin/features`) once the migrations are applied. Or by SQL:
```sql
update public.platform_settings set value = 'true'::jsonb where key = 'flags.league_hierarchy' and scope_type = 'global';
```
Turn on `flags.league_hierarchy` only. **Do not turn on `flags.league_enrolment_sync` yet.** With both on, the next profile or class change for a learner rebuilds that learner's cohort from the profile and can silently replace a change staff made on the roster screen (risk R-25, decision C-13). Turn the sync on only after the owner decides which record is authoritative (R-21).

Then, on Preview, as a Super Admin, in this order, reading each result before the next:
1. **Academic League setup** (administrator menu, `/admin/league`): create the Ghana regions, link schools to the market (all unlinked schools are linked at once, risk R-24), create the academic terms.
2. Run the **backfill check** and compare its counts with "What to expect" above. Create the enrolments only after the counts are accepted. The page asks for confirmation and works in batches.
3. As a verified school teacher or school administrator, open **Academic League roster** (shown in the teacher, school and administrator menus) for their school and enrol, promote, transfer and end one test learner. Check that a learner enrolled at another school appears only as "enrolled elsewhere", with no school name.
4. Compare the reconcile report with what you expect.

## 5. Compare Preview and Production

After Preview and again after Production, run the full read-only fingerprint on each and compare (it covers every `quizbox_*` schema, so `quizbox_league` is included):
```powershell
psql -At -F '|' -f scripts/release/schema-fingerprint.sql > fp-league-<project>.txt
python scripts/release/compare-fingerprint.py fp-league-preview.txt fp-league-production.txt --ignore-env
```
Run it with `--ignore-env` first, then without and review the grant differences by hand, as in the runbook. The League objects must be identical between the two projects. Other differences that existed before this change are not caused by it. Keep the output files out of git. If you also run the usual parts A and B, add the dated line to `docs/release/FINGERPRINT_HISTORY.md` as described there; remember they do not yet cover the League.

## Turn it off or undo

- **Off:** set `flags.league_hierarchy` (and `flags.league_enrolment_sync`) back to `'false'`. Pages and menu entries go, every function refuses, and no data is touched.
- **Undo (removes the League objects):** if the evidence ledger (below) was applied, run `supabase/rollback/league_evidence_ledger.sql` **first**: the Phase 01 foundation rollback drops the whole `quizbox_league` schema and would delete the ledger without warning. Then run the Phase 01 rollbacks in **reverse** order, one per paste: `supabase/rollback/league_school_roster.sql`, then `league_enrolment_sync.sql`, then `league_enrolment_backfill.sql`, then `league_hierarchy_foundation.sql`. The files are in `supabase/rollback/`. **The last one drops `quizbox_league` and with it every region, mapping, term and enrolment written since.** Export them first if any real data was written:
```sql
select * from quizbox_league.learner_enrolments;
```
  (and the other four tables). Nothing outside the League is changed by the migrations, so nothing outside it needs undoing.

## Open owner decisions that affect when this is safe to turn on

Primary levels (see "What to expect"); the authoritative record of a learner's school and level (R-21, R-25); how schools are linked to a market (R-24); how wide teacher access to a roster should be; consent and public display of minors (decision C-14, details in OD-13). See `docs/academic-league/DECISION_REGISTER.md` and `RISK_REGISTER.md`.

## Phase 02 slice A: the evidence ledger (apply only after Phase 01 is applied and checked)

`supabase/migrations/20261204140000_league_evidence_ledger.sql` adds two private tables (`evidence_ledger`, `evidence_status_events`), a writer that no browser can call, and three administrator or learner functions. It changes no existing table, function or policy. **Nothing writes to it yet**: the adapters that would write evidence are a later slice, so with the flag on the ledger stays empty. Applying it now only prepares the ground and lets the summary function be checked.

- **Needs** Phase 01 slices A to C applied (it refers to `quizbox_league.learner_enrolments`).
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204140000`, or paste `docs/release/sql-parts/20261204140000/p1.sql` to `p3.sql` in order. Each part is safe to run again.
- **Check after** (read-only): `select to_regclass('quizbox_league.evidence_ledger'), to_regclass('quizbox_league.evidence_status_events');` should return both names, and `select count(*) from quizbox_league.evidence_ledger;` should return 0.
- **Flag:** `flags.league_evidence_ledger`, off by default, and it also needs `flags.league_hierarchy`. Leave it off until an adapter exists.
- **Undo:** `supabase/rollback/league_evidence_ledger.sql`. It deletes anything written to the ledger, so export first if an adapter has run. Run it before any Phase 01 rollback.
- **Not proven:** the migration was run only on isolated PostgreSQL with stand-in tables, not on Preview or Production, and never against real evidence.

## Phase 02 slice B: evidence from assignments and challenges (apply only after slice A, and read the preview first)

`supabase/migrations/20261204150000_league_ledger_adapters.sql` adds one read-only function that shapes the existing assignment and challenge answers as ledger facts, and three administrator functions: `league_ledger_backfill_preview` (counts only), `league_ledger_backfill_apply(confirm, limit)` and `league_ledger_reconcile` (counts only). It changes no existing table, function, policy or trigger, and **nothing writes when a learner submits an attempt**: only your explicit apply writes, in batches, and never touches the source tables.

- **Needs** slice A (`20261204140000`) applied. Both flags (`flags.league_hierarchy` and `flags.league_evidence_ledger`) must be on for the functions to answer; with either off they refuse with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204150000`, or paste `docs/release/sql-parts/20261204150000/p1.sql` and `p2.sql` in order. Each part is safe to run again.
- **Read the preview before writing anything.** As an administrator, call `select public.league_ledger_backfill_preview();`. It reports, per source (ASSIGNMENT, CHALLENGE): how many rows exist, how many would be written, how many are skipped and why (UNANSWERED, INCONSISTENT_MARKS), and how many would carry an enrolment snapshot, a question version, a curriculum node and a response time. Expect few snapshots: evidence from before a learner's enrolment starts carries none, and no level has 10 learners with events yet.
- **Then apply, in batches:** `select public.league_ledger_backfill_apply(true, 500);` and repeat until `remaining` is 0. Then `select public.league_ledger_reconcile();`: `differs_from_source` and `ledger_without_source` should be 0 straight after, and `attempts_score_differs` shows attempts whose recorded score is not the sum of their answers.
- **What it decides for you, on defaults:** an unanswered question is not evidence; ASSESSMENT-mode assignments are CONTROLLED, PRACTICE-mode are SELF_PACED, challenges are COMPETITION; independence is UNKNOWN for all of it. These are the register's recommended defaults for OD-07, not decisions you have confirmed: stored as facts, they can be reinterpreted later, but a different rule about what to write would need a new migration.
- **Undo:** `supabase/rollback/league_ledger_adapters.sql` drops the four functions only; evidence already written stays in the ledger (to remove it, run `league_evidence_ledger.sql` as well, exporting first).
- **Not proven:** the migration ran only on isolated PostgreSQL with stand-in source tables, not on Preview or Production, and never against real attempts. The real tables may differ in ways the stand-ins do not show (extra constraints, row counts, values the tests did not imagine): the preview on Preview is the first real check.

## Phase 02 slice C: record challenge answers as they happen (the first change to an existing table; apply only after slice B has been backfilled and reconciled)

`supabase/migrations/20261204160000_league_ledger_live_challenge.sql` adds **one trigger on `public.challenge_attempts`**, a one-attempt reader, a private failure log and an administrator status function. When a learner submits a challenge (the attempt goes from not submitted to submitted and is not expired), the trigger writes that attempt's answered questions to the ledger, exactly as the slice B backfill would. No existing function, column, policy or grant changes.

- **Off by default.** `flags.league_ledger_live` (default off; it also needs `flags.league_evidence_ledger` and `flags.league_hierarchy`). With it off the trigger does nothing and a submission behaves as before (a test checks this on the stand-in).
- **A submission must never fail because of the ledger.** The whole body of the trigger sits in an exception block: on any error the ledger rows for that attempt are rolled back together and one line goes to `quizbox_league.ledger_live_failures`; if even that fails it is swallowed. A missed attempt is not lost: `league_ledger_reconcile()` shows it as `missing_from_ledger` and `league_ledger_backfill_apply` writes it.
- **Needs** slices A and B applied (`20261204140000`, `20261204150000`).
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204160000`, or paste `docs/release/sql-parts/20261204160000/p1.sql`. It is one paste and safe to run again.
- **Before turning the flag on:** (1) the flag is off after applying, so nothing changes yet; (2) on Preview, turn on the three flags, submit one real challenge as a test learner, then run `select public.league_ledger_live_status();` (failures should be 0) and `select public.league_ledger_reconcile();` (`missing_from_ledger` should not grow); (3) only then consider Production.
- **Watch it:** `select public.league_ledger_live_status();` as an administrator gives the failure counts and the last 20 failures (identifiers and a short database message only).
- **Turn it off:** set `flags.league_ledger_live` to false (instant, no deploy). **Undo:** `supabase/rollback/league_ledger_live_challenge.sql` drops the trigger, functions, failure log and flag; evidence already written stays.
- **Not proven:** the tests use a stand-in `challenge_submit` that follows the real function's order (answers stored, blanks stored, then one update setting `submitted_at`); the **real** function and tables were not exercised. The trigger fires on the real function's single update only if that function still sets `submitted_at` in an update, which it does in the migration that defines it today. Cost per submission with the flag off is one trigger call and one flag read; not measured on real data.

## Phase 02 slice D: record assignment, practice, sponsor and mock answers as they happen, and correct the reader (apply only after slice C; read the preview first)

`supabase/migrations/20261204170000_league_ledger_live_attempts.sql` does two things. It **replaces the reader** the slice B preview, backfill and reconcile use (risk R-26: slice B mislabelled sponsor and mock attempts, left out attempts with no assignment, and read an answer held in `selected_value` as unanswered). And it adds **one trigger on `public.attempts`** that writes an attempt's graded answers to the ledger when it becomes submitted. `qb_submit_attempt` and its wrapper are not edited.

- **Needs** slices A, B and C applied (`20261204140000`, `20261204150000`, `20261204160000`). The migration checks that the columns it reads exist and stops with `LG_SOURCE_SHAPE` naming any that do not. If it stops, nothing is installed; send me the message.
- **Off by default.** `flags.league_ledger_live_attempts` (default off; it also needs `flags.league_evidence_ledger` and `flags.league_hierarchy`). It is separate from the challenge flag on purpose. With it off a submission behaves as before.
- **A submission must never fail because of the ledger.** Same design as slice C: one exception block, the rows of that attempt roll back together, one line goes to `quizbox_league.ledger_live_failures` (source `ATTEMPT`), and a missed attempt shows as `missing_from_ledger` and is written by `league_ledger_backfill_apply`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204170000`, or paste `docs/release/sql-parts/20261204170000/p1.sql` (and the next parts if there are more, in order). Safe to run again.
- **Before applying anywhere:** run `league-attempt-map-check.ps1` (read-only) on Preview and Production and tell me what it shows. It reads what the migration files cannot: the live `core_qb_submit_attempt`, the triggers on `attempts`, whether attempts without an assignment exist, and how many answers sit in `selected_value`. If the live submit function differs from the file, slice D is changed to follow it before you apply.
- **If the slice B backfill was already applied** on a database, run `select public.league_ledger_backfill_preview();` first: `rows_under_another_source` above 0 means sponsor, mock or practice answers are recorded as ASSIGNMENT, and the apply will refuse (`LG_SOURCE_MISMATCH`) until that is dealt with. Do not apply the backfill on Production before this migration.
- **Read the preview** as an administrator: it now shows, per source (ASSIGNMENT, PRACTICE, SPONSOR, MOCK, CHALLENGE, UNCLASSIFIED), what would be written and what is skipped and why (`skipped_unanswered`, `skipped_not_graded`, `skipped_inconsistent_marks`, `skipped_unclassified`). A large `skipped_unclassified` means a kind of attempt the reader does not know yet.
- **Before turning the flag on:** (1) it is off after applying, so nothing changes yet; (2) on Preview, turn on the three flags, submit one real attempt of each kind as a test learner (a teacher assignment, quick practice, a mock exam, a scheduled assignment, a sponsor competition if one is open), then run `select public.league_ledger_live_status();` (failures should be 0) and `select public.league_ledger_reconcile();` (`missing_from_ledger` should not grow, `differs_from_source` should stay 0); (3) only then consider Production.
- **Watch it:** `select public.league_ledger_live_status();` shows both live switches, the failure counts, the failures by source, and the last 20 failures.
- **Turn it off:** set `flags.league_ledger_live_attempts` to false (instant, no deploy). **Undo:** `supabase/rollback/league_ledger_live_attempts.sql` drops the trigger, the new functions and the flag and puts the slice B and C functions back; evidence already written stays, and after it the slice B reader would label sponsor, mock and practice answers ASSIGNMENT again, so read the preview before running the backfill apply.
- **Not proven:** only isolated PostgreSQL with stand-in tables and a stand-in submit function (see `PHASE_02_DESIGN_NOTES.md` section 8). The real submit function, the real tables and the cost on real data are untested.

## Phase 02 slice E: question families and the repetition report (read-only; apply any time after slice A)

`supabase/migrations/20261204180000_league_question_families.sql` adds a private view that gives each ledger row its question family, and one administrator function, `public.league_ledger_family_report()`. It changes no existing object and writes nothing. No flag of its own: it answers only while `flags.league_hierarchy` and `flags.league_evidence_ledger` are on, and only for administrators.

- **Needs** slice A (`20261204140000`). The migration checks that `questions.duplicate_group_id` exists and stops with `LG_SOURCE_SHAPE` if it does not.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204180000`, or paste `docs/release/sql-parts/20261204180000/p1.sql`. It is one paste and safe to run again.
- **Use it:** as an administrator, `select public.league_ledger_family_report();`. It is most useful after the slice B and D backfills have been applied, because it measures the evidence that is in the ledger. Counts only.
- **What to look at:** `repeat_rows` against `rows_with_family` (how much of the evidence is the same family again), `repeat_rows_equivalent_only` (repeats the bank's grouping catches that a question-id check would miss), `times_answered`, and `rows_without_question` and `rows_question_missing` (evidence that cannot be placed in a family). Tell me the numbers: they decide OD-15 (how repeated questions are credited), needed in Phase 03.
- **Undo:** `supabase/rollback/league_question_families.sql` drops the view and the function. Nothing else changes.
- **Not proven:** isolated PostgreSQL with a stand-in questions table only. How well the real `duplicate_group_id` is filled is unknown until you run it.

## Phase 02 slice F: independence of an answer (a trigger on `public.responses`, OFF; apply after slice D, before the live writers)

`supabase/migrations/20261204190000_league_response_revisions.sql` records when a learner changes an answer after it was graded, labels ledger evidence ASSISTED, INDEPENDENT or UNKNOWN, and adds one administrator report. It changes no existing function, column, policy or grant. It adds a trigger on `public.responses` (fires only for an answer changed after grading) and one on `public.platform_settings` (fires only for its own flag).

- **Needs** slice D (`20261204170000`). The migration checks the columns it reads and stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_response_revisions`, off by default, in Admin, Feature switches. With it off nothing is recorded and every ledger row keeps independence UNKNOWN.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204190000`, or paste `docs/release/sql-parts/20261204190000/p1.sql` onward. Safe to run again.
- **Order matters.** Switch this flag on **before** `flags.league_ledger_live_attempts` and before any backfill apply. The ledger is append-only: a row written earlier keeps UNKNOWN and cannot be relabelled.
- **Try it on Preview:** turn the flag on; in a practice attempt answer a question, press "Check answer", try to change the answer if the screen lets you, submit; then as an administrator `select public.league_revision_report();` (counts) and `select public.league_ledger_live_status();` (failures by source: REVISION must be 0).
- **Undo:** `supabase/rollback/league_response_revisions.sql` (run before the slice D rollback). Drops both triggers, the two tables, the report and the flag and puts the slice D reader back. Evidence already in the ledger keeps its label.
- **Not proven:** isolated PostgreSQL with stand-ins only. The real save functions, the budget wrapper and the cost on real traffic were not exercised.

## Phase 03 slice G0: unanswered questions count as 0 (a reader change and one private view, no flag; apply after slice F)

`supabase/migrations/20261204200000_league_ledger_unanswered.sql` carries out the owner's decision OD-17: a question that is in a submitted attempt and was not answered is evidence of 0 marks out of its marks, so skipping a hard question can no longer raise a score. It replaces the three private readers (`ledger_attempt_rows`, `ledger_challenge_rows`, `ledger_source_rows`) and the backfill preview, and adds the private view `quizbox_league.evidence_with_attempt` (ledger row to its attempt, assessment and assignment). It adds no table, trigger or flag and changes no table, policy or grant of the live app.

- **Needs** slice F (`20261204190000`) and everything before it. The migration checks the columns it reads and that slice F is there, and stops with `LG_SOURCE_SHAPE` otherwise.
- **No flag of its own.** The live writers' flags (`flags.league_ledger_live`, `flags.league_ledger_live_attempts`) decide whether anything is written. With them off, applying this changes nothing in the ledger.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204200000`, or paste `docs/release/sql-parts/20261204200000/p1.sql` onward. Safe to run again.
- **What changes in what is read.** A blank answer (empty text, empty or JSON-null value, never graded) is now `UNANSWERED`, 0 of its marks, independence UNKNOWN. A question of a submitted attempt that has no response row at all is also `UNANSWERED`; its `source_ref` is `<attempt id>:<question id>`. A challenge question with no chosen option is `UNANSWERED`, 0 of 1. An answer that is present but was never graded is still skipped as `NOT_GRADED`, not turned into a zero.
- **Evidence already written.** Slices B to D wrote the answered rows only. The missing unanswered rows are added by the next `league_ledger_backfill_apply`; the preview now says how many (`would_write_unanswered`). Nothing already in the ledger is changed.
- **Check it on Preview before Production:** as an administrator run `select public.league_ledger_backfill_preview();` and read `would_write_unanswered` per source, then `select public.league_ledger_reconcile();` (`missing_from_ledger` is expected to show exactly those rows until the backfill is applied again). **Owner check on real data:** for a few submitted attempts, the marks available of the ledger rows of one attempt should add up to the worth of its assessment, and the number of rows to the number of its questions. If the app ever shows a learner fewer questions than the assessment lists (a random subset, for instance), the extra rows would be zeros the learner never saw: tell the agent before turning the live writers on (R-28).
- **Undo:** `supabase/rollback/league_ledger_unanswered.sql` (run before the slice F rollback). Drops the view and puts the slice B to D readers back. Unanswered rows already written to the ledger stay (it is append-only).
- **Not proven:** isolated PostgreSQL with stand-ins only. The real `qb_submit_attempt`, the real tables and the real attempts' question lists were not exercised.

## Phase 03 slice G: descriptive metrics (read-only, OFF behind its own flag; apply after slice G0)

`supabase/migrations/20261204210000_league_descriptive_metrics.sql` adds `public.league_metrics_for(learner, from, to)`, which returns the figures a learner's ledger rows support: totals, correct, incorrect, unanswered, accuracy as marks over marks with its denominator, unique questions and repeats, active days, sessions, by kind and by source, and a disclosure. It writes nothing, adds no table, trigger or policy, and changes no existing object. The rules and formulas are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.1.

- **Needs** slice G0 (`20261204200000`), slice E (families) and slice A (the ledger). The migration stops with `LG_SOURCE_SHAPE` if one is missing.
- **Flag:** `flags.league_scoring_descriptive`, seeded `false`; it also needs `flags.league_evidence_ledger`. Flag off: the function refuses with `QB_FEATURE_DISABLED`. Turn it on in Preview only after the ledger has been backfilled and reconciled.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204210000`, or paste `docs/release/sql-parts/20261204210000/p1.sql` onward. Safe to run again.
- **Who sees what:** a learner their own, a guardian while a consented link allows viewing progress, an administrator any learner. Anyone else gets `{}`.
- **Check it on Preview:** as an administrator, `select public.league_metrics_for('<a learner id>');`. Compare `overall.marks_awarded` and `overall.marks_available` with the sum over that learner's ledger rows, and `overall.answered + overall.unanswered` with `overall.rows`. Look at `disclosure`: a large `rows_without_attempt_link` means evidence the readers could not link to an attempt. Try a learner with thousands of rows and note the time (R-29).
- **Undo:** `supabase/rollback/league_descriptive_metrics.sql` (run before the slice G0 rollback). Drops the two functions and the flag; nothing else changes.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real tables, real volumes and reading cost were not exercised.

## Phase 03 slice G1: time to finish a question (a private table and a replacement of the slice D live writer; OFF behind its own flag; apply after slice G)

`supabase/migrations/20261204220000_league_question_ttf.sql` works out how long each answer of a submitted attempt took, from the database's own clock, and lets a learner read it. The rule is in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.6: the gap to the previous answer of the attempt (the first from the attempt's start), clamped to 1 to 300 seconds. The browser's own timer is never used. It adds one private table (`quizbox_league.question_ttf`, append-only), a derivation function, an administrator backfill and status, the learner's reader `league_time_for`, an administrator's per-question statistics, and **replaces `quizbox_league.ledger_attempt_live()`** (the slice D trigger function) so it also derives the times, in a separate exception block. No trigger is added or changed, and no table, policy or grant of the live app changes.

- **Needs** slice G0 (`20261204200000`) and slice D (`20261204170000`), and `public.attempts.started_at` and `public.curriculum_nodes`. The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_time_to_finish`, seeded `false`; it needs `flags.league_evidence_ledger`, and for new submissions to have ledger rows `flags.league_ledger_live_attempts`. Flag off: nothing is derived, the readers refuse (`QB_FEATURE_DISABLED`), and the ledger is written exactly as before.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204220000`, or paste `docs/release/sql-parts/20261204220000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production:** (1) turn the flag on in Preview only, submit a practice attempt and an assignment attempt as a test learner, then as an administrator `select public.league_time_status();` and `select public.league_time_for('<test learner id>');`: the seconds should look like the gaps you actually took, and `browser_mean_seconds` is shown beside the server mean for comparison. (2) **Check the submit path is not slower** (R-30): time a submission with the flag off and on. (3) `select public.league_ttf_backfill();` previews how many attempts already in the ledger have no time; run `select public.league_ttf_backfill(true, 200);` repeatedly until `attempts_pending` is 0.
- **Failures:** a derivation failure never blocks a submission or a ledger row; it is recorded under source `TTF` in `quizbox_league.ledger_live_failures` and counted in `league_time_status().failures_total`.
- **Undo:** `supabase/rollback/league_question_ttf.sql` (run before the slice G0 rollback). It puts the slice D live writer back exactly as it was and drops the objects and the flag. The stored times are derived data: applying the migration again and running the backfill works them out again.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real `qb_submit_attempt`, real stamps on real traffic, the real curriculum tree and the cost of the extra derivation were not exercised.

## Phase 03 slice H: the scoring policy (three private tables and ten functions; OFF behind its own flag; nothing seeded; apply after slice G1)

`supabase/migrations/20261204230000_league_scoring_policy.sql` adds the places where the League's parameters will live: policies, their versions (draft, approved, rejected) and a history. An administrator creates a policy, drafts a version, runs a **dry run** that writes nothing, and a **different** administrator approves or rejects it. An approved version can never be changed. It seeds **no** policy, nothing reads a policy yet, and it changes no existing object. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2B.

- **Needs** the Phase 01 foundation (`20261204100000`) and the app's `curriculum_nodes` and `academic_levels` tables. The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_policy`, seeded `false`; it also needs `flags.league_hierarchy`. Flag off: every function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261204230000`, or paste `docs/release/sql-parts/20261204230000/p1.sql` onward. Safe to run again (the tables, the flag and the functions are created only if missing or replaced).
- **Check it on Preview before Production, with the real curriculum:** (1) turn `flags.league_scoring_policy` on in Preview only. (2) As an administrator, `select public.league_policy_create('<market id>', 'quizbox-subject', 'QuizBox subject formula');`, then draft a version with two real subjects: `select public.league_policy_draft('<policy id>', '{"level_codes":["B7"],"required_subjects":[{"subject_node_id":"<subject id>","weight":50},{"subject_node_id":"<subject id>","weight":50}]}'::jsonb, current_date + 7);`. (3) `select public.league_policy_dry_run('<version id>');` and read `subjects`: the `topics` of each real subject must be the number of topics you expect (R-31), and `problems` must be empty. (4) Confirm the same administrator is refused (`LG_SELF_APPROVAL`) and a second administrator can approve. (5) Do not approve a version you do not intend to keep on Preview: an approved version cannot be edited, only superseded.
- **Undo:** `supabase/rollback/league_scoring_policy.sql`. It drops the three tables (and so every policy, version and history row, which is why the file warns: export `scoring_policy_versions` first if any was approved), the functions and the flag. Nothing else depends on them yet.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree (depth, node types, which topics a level requires), real administrators and real market memberships were not exercised.

## Phase 03 slice I: which evidence counts (one rule function and three readers; OFF behind its own flag; writes nothing; apply after slice H)

`supabase/migrations/20261205010000_league_scoring_eligibility.sql` adds the rule that decides, for every ledger row, whether it may count toward a ranking and, if not, why. It adds four parameters to a scoring policy (through the hooks slice H left), one private function that applies the rule, and three read functions: `league_eligibility_for` (a learner's own view), `league_eligibility_preview` (administrators: any version, a draft included, for one learner) and `league_eligibility_report` (administrators: counts only). It writes nothing, scores nobody and changes no existing object except the three hook functions of slice H. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2C.

- **Needs** slices H (policy), E (question families) and A (the ledger). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_eligibility`, seeded `false`; it also needs `flags.league_hierarchy`, `flags.league_evidence_ledger` and `flags.league_scoring_policy`. Flag off: every function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205010000`, or paste `docs/release/sql-parts/20261205010000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real evidence (this is the point of the slice):** (1) turn the four flags on in Preview only. (2) Draft a version of a Preview policy: `select public.league_policy_draft('<policy id>', '{"level_codes":["B7"],"required_subjects":[...]}'::jsonb, current_date + 7);` (the four new parameters take their defaults). (3) `select public.league_eligibility_report('<version id>');` and read `by_reason`: with the defaults **almost every row will say `INDEPENDENCE_UNKNOWN`**, because nothing recorded as independent before the capture was switched on (R-32). (4) Decide the cut-off date with the owner, draft a version that sets `unknown_independence_before`, and report again: `counted` should be the answers you expect. (5) Pick a real learner: `select public.league_eligibility_preview('<version id>', '<learner id>');` and compare each row's reason with what you know of that learner. (6) Run the family report (slice E) and compare `REPEAT_IN_FAMILY` against it.
- **Undo:** `supabase/rollback/league_scoring_eligibility.sql`. It drops the functions and the flag and puts the three hooks back to adding nothing. A policy draft that already holds the four new parameters is then refused by slice H's checks (`UNKNOWN_KEY`) until they are removed; approved versions never change.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real question bank's duplicate groups, real enrolments and real evidence were not exercised.

## Phase 03 slice J: the counted sample, subject mastery and QMI (four readers; OFF behind its own flag; writes nothing; apply after slice I)

`supabase/migrations/20261205020000_league_subject_mastery.sql` adds the computation of a learner's sample, subject mastery and QMI under a scoring policy, on request. It adds nine private functions and four read functions: `league_mastery_for` (a learner's own view), `league_mastery_preview` (administrators: any version, a draft included, for one learner), `league_mastery_blueprint` (administrators: the topics and the quota of each) and `league_mastery_report` (administrators: counts only). It writes nothing, stores no result, scores nobody on a screen and changes no existing object. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2D.

- **Needs** slices I (eligibility), H (policy), G1 (time to finish) and A (the ledger), and the `questions` and `curriculum_nodes` tables with the columns it reads (`status`, `validation_status`, `duplicate_group_id`, `curriculum_node_id`). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_mastery`, seeded `false`; it also needs `flags.league_hierarchy`, `flags.league_evidence_ledger`, `flags.league_scoring_policy` and `flags.league_scoring_eligibility`. Flag off: every function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205020000`, or paste `docs/release/sql-parts/20261205020000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with the real curriculum and bank (this is the point of the slice):** (1) turn the five flags on in Preview only. (2) Draft a version of a Preview policy with the real required subjects and weights. (3) `select public.league_mastery_blueprint('<version id>');` and read each subject's topics, quotas and banks: **a subject whose bank cannot fill the quotas can never be official (R-33)**, and a subject with an unexpected number of topics means the curriculum tree is not what the policy assumes. (4) Draft a version that accepts older evidence (`unknown_independence_before`, slice I) and pick a real learner: `select public.league_mastery_preview('<version id>', '<learner id>');`, then compare accuracy, counted questions and topics with what you know of that learner. (5) `select public.league_mastery_report('<version id>', null);` for how many learners would be official.
- **Undo:** `supabase/rollback/league_subject_mastery.sql`. It drops the functions and the flag; nothing else read them and nothing was stored.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree, the real question bank (and so the real quotas) and real evidence were not exercised.

## Phase 03 slice K: the practice, competition, coverage and growth indices (four readers; OFF behind its own flag; writes nothing; apply after slice J)

`supabase/migrations/20261205030000_league_scoring_indices.sql` adds the computation of QPI, QCI, QCOI and QGI under a scoring policy, on request, and two more parameters of a policy (`practice_evidence`, `competition_evidence`). It adds eleven functions and replaces three: the three policy hook functions of slice H, which slice I had already replaced (the rollback puts them back as slice I left them). It adds four read functions: `league_indices_for` (a learner's own view), `league_indices_preview` (administrators: any version, a draft included, for one learner), `league_growth_for` and `league_growth_preview`. It writes nothing, stores nothing, shows no score on a screen and changes no table. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2E.

- **Needs** slice J (`20261205020000`), and through it slices I, H, G1 and A. The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_indices`, seeded `false`; it also needs the five flags of slice J. Flag off: every function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205030000`, or paste `docs/release/sql-parts/20261205030000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real evidence:** (1) turn the six flags on in Preview only. (2) Draft a version of a Preview policy: the two new lists take their defaults. (3) `select public.league_indices_preview('<version id>', '<learner id>', '<period id>');` and compare each index with what you know of that learner: QMI from assignments, QPI from practice, QCI from competitions, QCOI as coverage. A practice-heavy learner should have a QPI and no QMI. (4) For a learner who has answered in two terms, `select public.league_growth_preview('<version id>', '<learner id>', '<term 1 id>', '<term 2 id>');` and read `status`, `reason` and the `levels` of both periods: **a learner who changed level is refused on purpose (R-34)**. (5) Decide the evidence lists with the owner (OD-26).
- **Undo:** `supabase/rollback/league_scoring_indices.sql`. It drops the functions and the flag and puts the three hooks back as slice I left them. A policy draft that already holds the two new parameters is then refused by slice H's checks (`UNKNOWN_KEY`) until they are removed; approved versions never change. Roll back slice L first if it was applied.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree, bank, enrolments and evidence were not exercised.

## Phase 03 slice L: stored index results, revisions and ranking keys (one private table and four administrator functions; OFF behind its own flag; apply after slice K)

`supabase/migrations/20261205040000_league_scoring_results.sql` adds **one private table**, `quizbox_league.index_results`, and nine functions (five private, four administrator functions: `league_results_compute`, `league_results_read`, `league_results_order`, `league_results_verify`). It changes no existing object, writes nothing to the ledger and shows nothing to a learner. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2F.

- **Needs** slice K (`20261205030000`). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_results`, seeded `false`; it also needs the six flags of slice K. Flag off: every function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205040000`, or paste `docs/release/sql-parts/20261205040000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real evidence:** (1) turn the seven flags on in Preview only. (2) Take an **approved** version and one real period, and work out **one learner first**: `select public.league_results_compute('<version id>', '<period id>', null, '<learner id>', null);` then `select public.league_results_read('<version id>', '<period id>', '<learner id>', null, null, false);`. (3) Run the same call again: it must store nothing (`inserted` 0). (4) `select public.league_results_verify('<version id>', '<period id>', null, null);` must say `differ` 0. (5) Only then time a batch (`league_results_compute` without a learner) on a small period before a large one (R-35), and look at `league_results_order('<version id>', '<period id>', 'QMI', null)`.
- **Undo:** `supabase/rollback/league_scoring_results.sql`. It drops the functions, the table and the flag. **The stored results go with the table**; export them first if you want to keep them. The ledger, the policies and slice K are untouched.
- **Not proven:** isolated PostgreSQL with stand-ins only; the cost of computing a real market, and the real curriculum, bank and evidence, were not exercised.

## Phase 03 slice M: the administrator scoring dry run (one function, counts only; OFF behind its own flag; apply after slice L)

`supabase/migrations/20261205050000_league_scoring_review.sql` adds **no table** and two functions (one private guard and one administrator function, `league_scoring_dry_run`). It changes no existing object, writes nothing, not even an audit row (the function is STABLE), and returns counts only. The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2G. The page that shows it, `/admin/league/scoring`, ships with the app and is only useful once this migration and its flags are on.

- **Needs** slice L (`20261205040000`). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_scoring_review`, seeded `false`; it also needs the seven flags of slices A to L. Flag off: the function refuses with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205050000`, or paste `docs/release/sql-parts/20261205050000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real evidence:** (1) turn the eight flags on in Preview only. (2) Take one real approved version and one real period and **look at a small sample first**: `select public.league_scoring_dry_run('<version id>', '<period id>', null, 50);`. Read `learners_total`, `learners_checked` and `sampled`; the `indices` counts; `untimed_answers` (answers with no stored time count as zero seconds, R-35); `would_store`; and `blueprint` (`can_reach_threshold` must be true for every subject you expect to be official). (3) Run the same call twice: the answers must be identical, and the count of rows in `quizbox_league.index_results` must not change. (4) Only then time it **without** the limit on one real period and write the time down (R-35). (5) Open `/admin/league/scoring` in the Preview app, choose the policy version, and read the methodology against the guide; tell me any sentence that is wrong.
- **Undo:** `supabase/rollback/league_scoring_review.sql`. It drops the function, its guard and the flag. Nothing was stored, so no data is lost. Slice L and its table are untouched.
- **Not proven:** isolated PostgreSQL with stand-ins only, and the page was not looked at in a browser; the cost of a whole market is unmeasured.

## Phase 04 slice N: the curriculum drill-down (two administrator functions, counts and one learner at a time; one empty private table; OFF behind its own flag)

`supabase/migrations/20261205060000_league_curriculum_drilldown.sql` adds two administrator functions (`league_curriculum_drilldown` and `league_curriculum_shape`), their private helpers, and **one empty private table**, `quizbox_league.question_indicator_links` (further indicators a question also evidences; nothing writes to it yet). It changes no existing object, writes nothing, not even an audit row (both functions are STABLE). The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2H.

- **Needs** slice J (`20261205020000`, the subject mastery). The migration stops with `LG_SOURCE_SHAPE` otherwise. It does **not** need slices K to M.
- **Flag:** `flags.league_curriculum_drilldown`, seeded `false`; it also needs the five flags of slices A to J. Flag off: both functions refuse with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205060000`, or paste `docs/release/sql-parts/20261205060000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real data:** (1) turn the six flags on in Preview only. (2) Run the shape report first: `select public.league_curriculum_shape('<version id>', null);`. It shows, as counts, how many nodes of each type exist below the required subjects, how many have bank questions and how many have evidence. **Please send me that answer**: it decides how the "enough evidence" thresholds (OD-29, slice O) are set. (3) For one real learner and one real period: `select public.league_curriculum_drilldown('<version id>', '<learner id>', '<period id>', null, 100);`, then open a subject by passing its `node_id` as the fourth argument. Check that `reconciles` is `true` at every level.
- **Undo:** `supabase/rollback/league_curriculum_drilldown.sql`. It drops the two functions, the helpers, the table and the flag. The table is empty unless someone filled it by hand: copy any rows first. Slices A to M are untouched.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree, bank and evidence were not exercised, and no page exists.

## Phase 04 slice O: evidence sufficiency and coverage (three administrator functions; one private append-only table of thresholds; OFF behind its own flag)

`supabase/migrations/20261205070000_league_curriculum_sufficiency.sql` adds three administrator functions (`league_curriculum_sufficiency`, `league_curriculum_thresholds_set` and `league_curriculum_thresholds_get`), their private helpers, and **one private append-only table**, `quizbox_league.curriculum_thresholds`, which starts empty (the defaults apply until a version is set). It changes no existing object. The two reading functions are STABLE and write nothing; only `league_curriculum_thresholds_set` writes (one row and one audit entry). The rules are in `docs/academic-league/ALGORITHM_GUIDE.md` section 11.2I.

- **Needs** slice N (`20261205060000`, the curriculum drill-down). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_curriculum_sufficiency`, seeded `false`; it also needs `flags.league_curriculum_drilldown` and the five flags before it. Flag off: all three functions refuse with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205070000`, or paste `docs/release/sql-parts/20261205070000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real data:** (1) turn the seven flags on in Preview only. (2) Read the defaults: `select public.league_curriculum_thresholds_get('<market id>');` (they say `DEFAULTS`). (3) For one real learner and one real period: `select public.league_curriculum_sufficiency('<version id>', '<learner id>', '<period id>', null);`, then open a subject by passing its `node_id` as the fourth argument. Look at how many indicators are `INSUFFICIENT_EVIDENCE`: if almost all are, the bank has too few questions per indicator for the proposed numbers, and the numbers (OD-29) should change, not the code. **Please send me that answer.**
- **Changing the numbers:** `select public.league_curriculum_thresholds_set('<market id>', '{"min_distinct_questions": 4}'::jsonb, 'YYYY-MM-DD', 'why you are changing it');`. A new version applies from its date and the old ones stay. Versions cannot be edited or deleted.
- **Undo:** `supabase/rollback/league_curriculum_sufficiency.sql`. It drops the three functions, the helpers, the table and the flag. **The threshold versions go with the table: copy them first** (`select * from quizbox_league.curriculum_thresholds;`) if you want to keep them. Slices A to N are untouched.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree, bank and evidence were not exercised, the numbers are proposals, and no page exists.

## Phase 04 slice P: deficiency detection and recommendations (two administrator functions, read-only; no table; OFF behind its own flag)

`supabase/migrations/20261205080000_league_curriculum_deficiency.sql` adds two administrator functions (`league_curriculum_deficiencies` for one learner and `league_curriculum_deficiency_counts`, counts only) and their private helpers. It adds **no table**, writes nothing when read, and changes no existing function, table, trigger, policy or grant.

- **Needs** slice O (`20261205070000`, the evidence sufficiency). The migration stops with `LG_SOURCE_SHAPE` otherwise.
- **Flag:** `flags.league_curriculum_deficiency`, seeded `false`; it also needs `flags.league_curriculum_sufficiency` and every flag before it. Flag off: both functions refuse with `QB_FEATURE_DISABLED`.
- **Apply** (Preview first): `.\scripts\release\Copy-Sql.ps1 -Migration 20261205080000`, or paste `docs/release/sql-parts/20261205080000/p1.sql` onward. Safe to run again.
- **Check it on Preview before Production, with real data:** (1) turn the eight flags on in Preview only. (2) Counts first, on a small fixed sample: `select public.league_curriculum_deficiency_counts('<version id>', '<period id>', 'topic', null, 50);`. It names no learner and says how many learners were looked at, how many topics show a deficiency, how many are only gaps in evidence, and how many deficiencies the bank cannot serve. **Please send me that answer.** (3) For one real learner: `select public.league_curriculum_deficiencies('<version id>', '<learner id>', '<period id>', 'topic');`. (4) Try the whole market only after the sample came back quickly: leave the last argument out.
- **What it means:** a deficiency is a topic with enough evidence (the minimums of slice O) and an accuracy below the deficiency line (proposed 50 per cent). A topic with too little evidence is a gap in evidence, never a deficiency. The recommendation is a fixed object (practise this node, how many bank questions, how many unseen); a node with no bank question is not recommended. Nothing is assigned or sent.
- **Undo:** `supabase/rollback/league_curriculum_deficiency.sql`. It drops the two functions, the helpers and the flag. Nothing else was added, so no data is lost. Slices A to O are untouched.
- **Not proven:** isolated PostgreSQL with stand-ins only; the real curriculum tree, bank and evidence were not exercised, the cost over a whole market is unmeasured, and no page exists.

## Phase 04 slice Q — assignment-aware remediation

Migration 20261205090000 adds a private status history, an administrator refresh and a counts-only read. Apply Group 10 on Preview after Group 9 and confirm the fingerprint. The feature ships off.

- Use .\scripts\release\Copy-Sql.ps1 -Migration 20261205090000 and paste both parts in order.
- With separate approval for pilot flags and cases, check that an assignment for another learner does not count, a repeat refresh adds no event, and resolution needs fresh eligible evidence. Report counts and timing without learner identifiers.
- Switch off the flag to close both functions. If schema rollback is needed, preserve any event history the owner requires before running supabase/rollback/league_curriculum_remediation.sql. It drops the status history.

## Phase 10 slice H: next milestones (one read-only function; OFF behind its own flag)

Apply `20261210110000_league_milestones.sql` to **Preview first** (parts in `sql-parts/20261210110000/`), run the fingerprint, then Production. It needs the hierarchy (`20261204100000`), badge registry (`20261208020000`) and stored results (`20261205040000`) migrations. Applying it changes nothing: `flags.league_milestones_v1` is seeded off. Before turning it on, read OD-31 in `docs/academic-league/DECISION_REGISTER.md`: it shows learners and consented guardians their own best official result and, while the remediation switch is on, topics found weak. Undo: `supabase/rollback/league_milestones.sql`.

## Badge issue fix (replaces one function)

Apply `20261213010000_league_badge_qualify_fix.sql` to **Preview first** (`docs/release/sql-parts/20261213010000/p1.sql`), run the fingerprint, then Production. It needs the badge registry (`20261208020000`). It switches nothing on and is safe to run again. The fingerprint shows `ok` only when the new function body is there. Undo: `supabase/rollback/league_badge_qualify_fix.sql`, which brings back the version that cannot issue badges.

## Issue badges from stored results (OFF behind its own flag)

Apply `20261214010000_league_badge_issue_run.sql` to **Preview first** (parts `p1.sql` to `p3.sql` in `sql-parts/20261214010000/`, in order), run the fingerprint, then Production. It needs the badge registry and the badge issue fix (`20261213010000`) first and stops with `LG_SOURCE_SHAPE` otherwise. Turn on `flags.league_badge_issuing_v1` only when you intend to issue; it also needs the badge registry switches. Undo: `supabase/rollback/league_badge_issue_run.sql` (awards already issued are kept).

## Publication safeguards

Apply `20261215010000_league_publication_safeguards.sql` to **Preview first** (parts in `sql-parts/20261215010000/`), run the fingerprint, then Production. It needs the publication foundation (`20261208030000`). It shortens names already stored and switches nothing on. Undo: `supabase/rollback/league_publication_safeguards.sql`, then keep the public leaderboard switch off.

## Badge notices (OFF behind its own flag)

Apply `20261216010000_league_badge_notices.sql` to **Preview first** (parts in `sql-parts/20261216010000/`), run the fingerprint, then Production. It needs the badge registry (`20261208020000`). On Preview, issue one badge with the flag on and check the learner's notification before Production. Undo: `supabase/rollback/league_badge_notices.sql`.

## Badge sharing and checking (OFF behind its own flag)

Apply `20261217010000_league_badge_verification.sql` to **Preview first** (parts in `sql-parts/20261217010000/`), run the fingerprint, then Production. It needs the integrity migration (`20261212010000`). This adds a function anyone can call without signing in: on Preview, check an unshared code answers `{"found": false}` before Production. Undo: `supabase/rollback/league_badge_verification.sql`.

## Results console (OFF behind its own flag)

Apply `20261218010000_league_results_console.sql` to **Preview first** (parts in `sql-parts/20261218010000/`), run the fingerprint, then Production. It needs stored results (`20261205040000`). On Preview, work one term out from `/admin/league/results` and note how long a batch takes. Undo: `supabase/rollback/league_results_console.sql`.
