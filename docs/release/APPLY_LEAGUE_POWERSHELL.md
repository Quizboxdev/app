# Apply the Academic League migrations: PowerShell, step by step

For the owner. Agents never run this (see `AGENTS.md` section 5 and 7). It applies the 23 League migrations, `20261204100000` to `20261205090000`, **Preview first, then Production**, by pasting prepared SQL into the Supabase SQL Editor. Nothing here switches a League feature on: every migration ships with its flags `false`.

Detail on each migration and what to check afterwards is in `docs/release/APPLY_LEAGUE.md`.

If you already applied the first 16 (up to `20261205020000`), you only need Groups 6, 7, 8 and 9 of Step 5 (the six newest migrations): Steps 3, 4 and 6 will show the first 16 as `ok`, and you skip them.

## Before you start

- [ ] The pull requests for slices K and L ("indices and stored results"), slice M ("scoring dry run"), and Phase 04 slices N ("curriculum drill-down"), O ("evidence sufficiency"), P ("deficiency detection") and Q ("remediation status") are **merged** on GitHub, so the last migration (`20261205090000`) is on `main`. Slices A to J are already on `main`.
- [ ] You are signed in to Supabase and can open both projects: **Preview** `fngdtxayfoiffbcbmcum`, **Production** `fmgccmqxfjppqydkhaiu`.
- [ ] You have 60 to 90 minutes without interruption for Preview. Do Production on another day, after Preview has been checked.
- Do **not** use `supabase db push`. The migration history on both projects does not equal the repository. You paste the parts by hand.

## Step 1. Get a clean copy of `main`

Do not use the working folder that holds question banks and scratch files. In PowerShell:

```powershell
cd $HOME
git clone https://github.com/Quizboxdev/app.git quizbox-release
cd quizbox-release
git log --oneline -3
```

If you already have a clone, update it instead:

```powershell
cd $HOME\quizbox-release
git fetch origin
git checkout main
git pull --ff-only origin main
```

Check that one of the newest lines of `git log --oneline -4` mentions "slice M" (scoring dry run) and one "slices K and L" (indices and stored results). If it does not, stop: that pull request is not merged yet.

## Step 2. Check that the SQL parts match the migrations

```powershell
npm ci
npx vitest run lib/core/release-kit.test.ts
```

Expected: `8 passed`. If it fails, stop and tell me.

## Step 3. List what exists

```powershell
.\scripts\release\Copy-Sql.ps1 -List
```

You should see the 23 League lines, from `20261204100000 league_hierarchy_foundation 5 part(s)` to `20261205090000 league_curriculum_remediation 2 part(s)`. The last seven are `20261205030000 league_scoring_indices 4 part(s)`, `20261205040000 league_scoring_results 3 part(s)`, `20261205050000 league_scoring_review 2 part(s)`, `20261205060000 league_curriculum_drilldown 3 part(s)`, `20261205070000 league_curriculum_sufficiency 4 part(s)`, `20261205080000 league_curriculum_deficiency 3 part(s)` and `20261205090000 league_curriculum_remediation 2 part(s)`.

## Step 4. PREVIEW: read-only check of what is already there

Open **Preview** in Supabase, then SQL Editor, New query.

```powershell
.\scripts\release\Copy-Sql.ps1 -Fingerprint
```

The script copies fingerprint part A to your clipboard. Paste it in the SQL Editor, press Run, and keep the result table. Press Enter in PowerShell and do the same for part B.

Read the `status` column of the League rows (versions starting `202612`):

| Status | What to do |
|---|---|
| `MISSING` | Not applied. Apply it in Step 5. |
| `ok` | Already applied. **Skip it. Never run it again.** |
| `PARTIAL` | **Stop.** Send me the result table before running anything. |

The League migrations also need the older tables they read (`questions`, `assignments`, `attempts`, `responses`, `curriculum_nodes`, `profiles` and others). If any **non-League** row you recognise as one of those says `MISSING`, stop and send me the table. A League migration stops by itself with `LG_SOURCE_SHAPE` and changes nothing when something it needs is absent.

## Step 5. PREVIEW: apply the migrations that say MISSING, in this order

Apply them oldest first. Each later one needs the earlier ones. For each migration, run the command, paste every part it copies into the SQL Editor of **Preview**, press Run, expect **Success**, then press Enter in PowerShell for the next part.

Apply the migrations in small groups so a failure is easy to find. After each group, run Step 6.

**Group 1: hierarchy and enrolments (Phase 01)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204100000,20261204110000,20261204120000,20261204130000
```

**Group 2: the evidence ledger (Phase 02)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204140000,20261204150000,20261204160000,20261204170000
```

**Group 3: question families, revisions, unanswered rows**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204180000,20261204190000,20261204200000
```

**Group 4: metrics, time to finish, scoring policy**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261204210000,20261204220000,20261204230000
```

**Group 5: eligibility, sample and mastery**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205010000,20261205020000
```

**Group 6: the other indices, stored results and the dry run**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205030000,20261205040000,20261205050000
```

**Group 7: the curriculum drill-down (Phase 04 slice N)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205060000
```

**Group 8: the evidence sufficiency (Phase 04 slice O)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205070000
```

**Group 9: the deficiency detection (Phase 04 slice P)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205080000
```

**Group 10 — assignment-aware remediation (Phase 04 slice Q)**

```powershell
.\scripts\release\Copy-Sql.ps1 -Migration 20261205090000
```

If any part shows an error, **stop at once**, copy the full error text, and send it to me. Do not run the next part. Do not retry by editing the SQL.

## Step 6. PREVIEW: confirm after each group

```powershell
.\scripts\release\Copy-Sql.ps1 -Fingerprint
```

Run parts A and B again on Preview. Every migration you applied must now say `ok`. If one says `PARTIAL`, stop and send me the result.

## Step 7. PREVIEW: confirm every flag is still OFF

Paste into the SQL Editor of Preview and Run:

```sql
select key, value from public.platform_settings
where key like 'flags.league%' and scope_type = 'global' order by key;
```

Expected: every `flags.league_*` row has `value = false`. If any says `true`, stop and tell me.

## Step 8. PREVIEW: try the features (optional, Preview only, with real data)

Only after Steps 6 and 7 pass. Switch the flags on **in Preview only**, in this order (each needs the ones before it):

1. `flags.league_hierarchy`
2. `flags.league_evidence_ledger`
3. `flags.league_scoring_policy`
4. `flags.league_scoring_eligibility`
5. `flags.league_scoring_mastery`
6. `flags.league_scoring_indices`
7. `flags.league_scoring_results`
8. `flags.league_scoring_review`
9. `flags.league_curriculum_drilldown` (needs 1 to 5 only)
10. `flags.league_curriculum_sufficiency` (needs 1 to 5 and 9)
11. `flags.league_curriculum_deficiency` (needs 1 to 5, 9 and 10)

Use Admin, Feature switches in the Preview app, not SQL. Then follow the "Check it on Preview" paragraph of each slice in `docs/release/APPLY_LEAGUE.md` (slices I and J are the important ones: the eligibility report and `league_mastery_blueprint` on the real question bank; for slices K and L, work out the results of one real period for one real learner and read them back; for slice M, run the dry run on a sample of 50 learners first and open `/admin/league/scoring`; for slice N, run `league_curriculum_shape` first and send the answer back). When you are done, switch them back off unless you want them on.

## Step 9. Decide before Production

| Question | Why it matters |
|---|---|
| The independence cut-off date `unknown_independence_before` (OD-24, risk R-32) | Until it is set, **no answer counts**, so no learner gets a mastery or QMI. Setting it too late lets unverified help count. |
| Confirm the defaults in OD-22, OD-23, OD-24 and OD-25 in `docs/academic-league/DECISION_REGISTER.md` | They change what a figure means. |
| `league_mastery_blueprint` on Preview: can the real bank fill every subject's quota? | A subject whose bank is too small can never be official (R-33). |
| Confirm the defaults in OD-26 and OD-27 (the evidence lists of QPI and QCI, growth only at one level, what is stored and how a revision is made) | They change what a stored figure means (R-34, R-35). |

## Step 10. PRODUCTION: the same, one group at a time

Production has no League yet (checked 2026-12-04: no `quizbox_league` schema), and it holds no verified schools. Repeat Steps 4 to 7 on **Production** (`fmgccmqxfjppqydkhaiu`), opening Production in Supabase each time:

```powershell
.\scripts\release\Copy-Sql.ps1 -Fingerprint
```

Then the nine groups of Step 5, with the fingerprint after each group. Keep every flag **off** on Production until Preview has been used with real data and you have decided Step 9.

## Undo

To undo the **newest** migration, copy its rollback and paste it in the SQL Editor of the project:

```powershell
.\scripts\release\Copy-Sql.ps1 -Rollback league_curriculum_deficiency
```

The rollback files are in `supabase\rollback\`, one per migration. Undo in the **reverse** order of applying (newest first: `league_curriculum_deficiency`, then `league_curriculum_sufficiency`, then `league_curriculum_drilldown`, then `league_scoring_review`, then `league_scoring_results`, then `league_scoring_indices`, then `league_subject_mastery`). Rolling back `league_curriculum_sufficiency` drops the threshold versions with the table, so copy them first if you want to keep them; rolling back `league_scoring_results` drops the stored results table, so export it first if you want to keep what was stored; the evidence and the policies are untouched. Rolling back a ledger migration does not delete the evidence rows already written.

## Record what you did

Write down for each project: the date, each migration applied, the fingerprint result before and after, and anything unexpected. Send it to me, or add it to `docs/release/` in a pull request.
