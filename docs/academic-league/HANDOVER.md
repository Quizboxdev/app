# Handover: continuing the Academic League programme

For the next developer or agent. Read `AGENTS.md` first; it overrides anything here.

## Where things are

| Item | Location |
|---|---|
| Master plan (owner's, unmodified copy) | `docs/academic-league/MASTER_IMPLEMENTATION_PLAN.md` |
| Phase 00 results | `VALIDATION_REPORT.md` (start here), `EXISTING_SYSTEM_AUDIT.md` |
| **How the League decides things** (algorithm, formulas, tables with sample records; living document) | `ALGORITHM_GUIDE.md` |
| Registers | `DECISION_REGISTER.md`, `RISK_REGISTER.md`, `DEPENDENCY_REGISTER.md`, `MIGRATION_REGISTER.md`, `TEST_REGISTER.md` |
| Branch | `claude/academic-league-phase00` (local commit; not pushed unless the owner has done so) |
| Design prototype and Visual Product Outlook | Owner's content folder `Content/Academic League/` (outside the repository; never commit) |

## Safe way to continue

1. `git fetch origin`, then `git worktree add -b claude/<topic> <folder> origin/main`. Work in a clean worktree, not the owner's content-laden folder.
2. Do not start Phase 01 until the prerequisites in `VALIDATION_REPORT.md` "Next phase" are met. In particular do not write a migration that references a table listed in audit 4.4 without its real DDL.
3. One topic per branch and pull request. Every League behaviour behind a default-off `flags.league_*` setting, with a test proving nothing changes when off.
4. Migrations: new timestamp greater than `20261130100000`, rollback file, pglite test, release-kit regeneration. **Never apply** migrations; the owner applies them to Preview, compares fingerprints, then Production.
5. Run `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build` before any PR and report results honestly, including the two known failures until they are fixed.
6. Update the registers and `CHANGELOG.md` in the same pull request as the change.
7. Update `ALGORITHM_GUIDE.md` in the same pull request whenever a rule, table, column, function, flag, formula or parameter changes (its section 16 says how), and regenerate its sample records from `lib/core/league-algorithm-guide-sql.test.ts`, never by hand. A new formula is written there before it is built.

## Things that are easy to get wrong

- **Do not call the existing `mastery_records` score "QMI".** Different formula, different inputs, undocumented weights.
- **Do not trust `learning_events.hint_used` and `attempt_number`**: they are written as constants.
- **Do not report static RLS findings.** The scanner cannot read loop-applied RLS; confirm against a live database.
- **Do not import prototype code, fonts, colours or data.** It is a design reference with placeholder branding.
- **Level names:** database codes are `B7` to `B9` and `SHS1` to `SHS3`; the prototype says "Basic n". Wait for OD-02.
- **Migration version prefixes** in older files are not all calendar dates; do not parse them as dates.
- **Public identity of minors:** no full name, school or contact on any public surface (R-05).

## Reproducing the Phase 00 baseline

```powershell
git worktree add -b claude/baseline-check ..\baseline origin/main
cd ..\baseline
npm ci
$env:NEXT_PUBLIC_SUPABASE_URL = "https://example-ci.supabase.co"
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_ci_dummy"
npx tsc --noEmit
npx eslint .
npx vitest run
npm run build
```

Expected at `890697a5`: tsc and build pass; vitest shows the two failures in `TEST_REGISTER.md`.

## Open questions waiting on the owner

`DECISION_REGISTER.md` Part A (OD-01 to OD-12) and `DEPENDENCY_REGISTER.md` items D-01 to D-05 and D-11.
