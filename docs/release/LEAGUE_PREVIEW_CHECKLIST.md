# League Preview checklist

Built 2026-12-08 from `origin/main` at `0fb8cda7`. For the owner. Written before the Production apply and kept for the next one; the agent ran nothing against a database.
Preview = `fngdtxayfoiffbcbmcum`. Production = `fmgccmqxfjppqydkhaiu`.

Stop at the first error or `PARTIAL`. Do not edit SQL and retry. Do not use `supabase db push`.

## 0. Answer saving (resolved on 2026-12-08)

Timed attempts need `qb_save_responses_batch` (migration `20261206130000`). Production lacked it on 2026-12-08; the owner then applied it. Pull request 210 added a fallback to single saves. Still open: a timed attempt tested on the live site.

```sql
select to_regprocedure('public.qb_save_responses_batch(uuid,jsonb)') is not null as batch_save_present;
```

## Status on 2026-12-08

- Production: after the owner applied the missing migrations, `MIGRATION_GAP_CHECK.sql` (same folder) returned no rows. It checks object names only.
- Production: several League switches were on, including `league_enrolment_sync`. The owner will set them in Feature switches.

## 1. Prepare a clean copy

Use a separate, up-to-date clone.

```powershell
git clone https://github.com/Quizboxdev/app.git $HOME\quizbox-release
```

```powershell
cd $HOME\quizbox-release
```

If the folder already exists, run `git pull --ff-only origin main` inside it instead of cloning.

```powershell
npm ci
```

```powershell
npx vitest run lib/core/release-kit.test.ts
```

```powershell
.\scripts\release\Copy-Sql.ps1 -List
```

- [ ] Release-kit test passes
- [ ] The list ends at `20261208050000 league_school_dashboard`

## 2. See what Preview already has

```powershell
.\scripts\release\Copy-Sql.ps1 -Fingerprint
```

Run both parts in the Preview SQL Editor. For each `202612...` row: `MISSING` = apply, `ok` = skip, `PARTIAL` = stop. The fingerprint checks object names only, not definitions or permissions.

- [ ] Result saved
- [ ] No `PARTIAL`
- [ ] No older table the app uses shows `MISSING`

`APPLY_LEAGUE.md` also asks for a read-only `league-attempt-map-check.ps1` run before applying `20261204170000`. That script is not in the repository. If you do not have it, ask for it to be rebuilt before group 2.

- [ ] Attempt map check done, or replaced

## 3. Apply, in order, only what says MISSING

After each group, run the fingerprint again and confirm every applied row says `ok`.

- [ ] **1. Hierarchy and enrolments**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204100000,20261204110000,20261204120000,20261204130000
```
- [ ] **2. Evidence ledger**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204140000,20261204150000,20261204160000,20261204170000
```
- [ ] **3. Families, revisions, unanswered**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204180000,20261204190000,20261204200000
```
- [ ] **4. Metrics, timing, scoring policy**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204210000,20261204220000,20261204230000
```
- [ ] **5. Eligibility and mastery**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205010000,20261205020000
```
- [ ] **6. Indices, stored results, dry run**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205030000,20261205040000,20261205050000
```
- [ ] **7. Curriculum analysis and remediation**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205060000,20261205070000,20261205080000,20261205090000
```
- [ ] **8. Ranking and totals**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261206010000,20261206020000,20261206030000
```
- [ ] **9. Answer batching** (skip if done in step 0)
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261206130000
```
- [ ] **10. Badges**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261208010000,20261208020000
```
- [ ] **11. Public leaderboard**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261208030000
```
- [ ] **12. Learner and school insights**
```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261208040000,20261208050000
```

## 4. Check with every flag off

```sql
select key, value from public.platform_settings
where key like 'flags.league%' and scope_type = 'global' order by key;
```

- [ ] Every row is `false` (the migrations seed 26)

```sql
select p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'league\_%'
  and has_function_privilege('anon', p.oid, 'execute')
order by 1;
```

- [ ] Only these appear: `league_public_leaderboard`, `league_public_markets`, `league_public_my_rank`. Anything else: stop.

```sql
select c.relname, c.relrowsecurity as rls,
       has_table_privilege('anon', c.oid, 'select') as anon_select,
       has_table_privilege('authenticated', c.oid, 'select') as signed_in_select
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'quizbox_league' and c.relkind = 'r' order by 1;
```

- [ ] No table can be selected by `anon` or signed-in users; review any with `rls = false`
- [ ] On preview.quizbox.io: no League menu entries; sign-in, practice, classes and admin work
- [ ] One timed attempt saves answers and submits
- [ ] One practice attempt and one challenge submit normally

## 5. Turn features on (optional, Preview only)

Use Admin, Feature switches. Turn on one at a time. Read the matching "Check it on Preview" note in `docs/release/APPLY_LEAGUE.md` before moving on.

**Order matters here: the evidence ledger is append-only, so mistakes in labelling cannot be corrected.**

- [ ] `league_hierarchy`, then set up regions and terms at `/admin/league` and run the enrolment backfill check
- [ ] `league_evidence_ledger`
- [ ] `league_response_revisions` (before any backfill or live writer)
- [ ] `select public.league_ledger_backfill_preview();` and read the counts (this and the next calls need an administrator identity; the plain SQL Editor may refuse them)
- [ ] `select public.league_ledger_backfill_apply(true, 500);` until `remaining` is 0
- [ ] `select public.league_ledger_reconcile();`
- [ ] `league_ledger_live`, then `league_ledger_live_attempts`; submit one attempt of each kind; `select public.league_ledger_live_status();` shows 0 failures
- [ ] `league_scoring_descriptive`, `league_time_to_finish`
- [ ] `league_scoring_policy`, `league_scoring_eligibility`, `league_scoring_mastery`
- [ ] `league_scoring_indices`, `league_scoring_results`, `league_scoring_review`
- [ ] `league_curriculum_drilldown`, `league_curriculum_sufficiency`, `league_curriculum_deficiency`, `league_curriculum_remediation`, `league_curriculum_console`
- [ ] `league_ranking_contract`, `league_eligible_ranking_preview`, `league_institutional_aggregation`
- [ ] `league_badge_design_v1`, `league_badge_issuance`
- [ ] `league_dashboard_insights_v1`, `league_school_dashboard_v1`

**Leave off:**

- `league_enrolment_sync`: it can silently overwrite roster changes made by staff (R-25).
- `league_public_leaderboard_v1`: it shows results publicly, including for minors. Decide consent and display rules first.

Preview had no schools when last checked (4 December), so school screens need test schools.

## 6. Decide before Production

- [ ] Independence cut-off date (OD-24). Until set, no answer counts toward mastery.
- [ ] Defaults in OD-22 to OD-27
- [ ] Whether the question bank can fill each subject's quota
- [ ] Whether primary levels (Basic 4 to 6) are in the League
- [ ] Production backup taken
- [ ] Preview and Production fingerprints compared (`APPLY_LEAGUE.md`, section 5)

## Undo

Turn the flag off first. To remove objects, roll back newest first:

```powershell
.\scripts\release\Copy-Sql.ps1 -Rollback league_school_dashboard
```

Rollback files are in `supabase\rollback\`. Some drop stored data, so read the file and export first. Run `league_evidence_ledger` before `league_hierarchy_foundation`, which drops the whole `quizbox_league` schema.

## Gaps in this checklist

- `APPLY_LEAGUE.md` stops at Phase 04 and the PowerShell guide at 23 migrations. Nobody has written functional checks for ranking, badges, public leaderboard or insights, and I have not written them here.
- The order for those later flags follows the dependencies in the migration files. It has not been rehearsed.
