# Phase 10, slice A: the learner trophy cabinet

Phase 10 (`MASTER_IMPLEMENTATION_PLAN.md`) is split into small, default-off slices. This first slice delivers the **personal badge collection** and the **historical achievement record** only.

## What is built

- `public.league_trophy_cabinet(p_learner, p_limit default 200)`: a read-only function behind `flags.league_trophy_cabinet_v1`. The database also requires `flags.league_hierarchy` and `flags.league_badge_issuance`.
- Who can read: the learner, an administrator, or a guardian whose consented link allows viewing progress (the same `quizbox_league.sees_all` rule as the Phase 09 learner insights). Anyone else receives `authorized: false` and an empty list, never an error that reveals the learner exists.
- The TypeScript wrapper `trophyCabinet` in `lib/api/league.ts`. **No screen is built in this slice.**

## The state of a trophy

| State | Rule |
|---|---|
| `REVOKED`, `SUPERSEDED` | The registry (Phase 07) says so. The revocation reason is not returned. |
| `ACTIVE` | Finalized, and its award period has not ended (or it has no period). |
| `ARCHIVED` | Finalized, and its award period has ended. It stays in the cabinet permanently. |

The list reads only `badge_awards` rows, so a grade promotion, a school transfer or a removed school membership cannot change it. The SQL test proves this by transferring and promoting a learner and comparing the cabinet before and after.

## What is not in this slice (later Phase 10 slices)

Current milestone targets, the academic passport, the badge education experience, achievement notifications, authorized social sharing, credential verification and the Hall of Fame. Each needs its own flag and consent decisions; none is started. The test "private achievements cannot be shared" and "verification identifiers cannot expose private learner data" belong to the sharing and verification slices.

## Not verified

Tested on isolated PostgreSQL with stand-in badge tables (columns only, no foreign keys); the real registry migration is covered by its own contract test, so integration of the two is not proven by a single database run. No screen exists, so nothing was looked at in a browser. Nothing was applied to Preview or Production.

## Slice C: the academic passport, first part

- `public.league_academic_passport(p_learner)`: read only, behind `flags.league_academic_passport_v1` (the database also needs `flags.league_hierarchy` and `flags.league_badge_issuance`). Same readers as the cabinet: the learner, an administrator, or a consented guardian.
- **Levels**: the learner's enrolment ledger rows, newest first (level, section, school name, dates, current or ended, verification, end reason). **Highest by scope**: the best finalized badge in each scope; revoked and superseded awards never count.
- Not returned: who made a change, how an enrolment was created, class or market internals, any revocation reason, other learners.
- The TypeScript wrapper is `academicPassport` in `lib/api/league.ts`. No screen in this slice.
- Still to come for the passport: subject mastery history, practice and competition activity, academic growth, curriculum coverage, completed interventions and historical rankings; then sharing and verification.

### Not verified (slice C)

Tested on isolated PostgreSQL with stand-in accounts, schools and badge tables (the enrolment ledger is the real one from the hierarchy migration). The real badge registry migration was not run in the same database. No screen exists, nothing was looked at in a browser and nothing was applied to Preview or Production.
