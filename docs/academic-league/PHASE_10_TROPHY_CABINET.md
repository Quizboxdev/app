# Phase 10, slice A: the learner trophy cabinet

Phase 10 (`MASTER_IMPLEMENTATION_PLAN.md`) is split into small, default-off slices. This first slice delivers the **personal badge collection** and the **historical achievement record** only.

## What is built

- `public.league_trophy_cabinet(p_learner, p_limit default 200)`: a read-only function behind `flags.league_trophy_cabinet_v1`. The database also requires `flags.league_hierarchy` and `flags.league_badge_issuance`.
- Who can read: the learner, an administrator, or a guardian whose consented link allows viewing progress (the same `quizbox_league.sees_all` rule as the Phase 09 learner insights). Anyone else receives `authorized: false` and an empty list, never an error that reveals the learner exists.
- The TypeScript wrapper `trophyCabinet` in `lib/api/league.ts`. No screen is built in slice A.

## The state of a trophy

| State | Rule |
|---|---|
| `REVOKED`, `SUPERSEDED` | The registry (Phase 07) says so. The revocation reason is not returned. |
| `ACTIVE` | Finalized, and its award period has not ended (or it has no period). |
| `ARCHIVED` | Finalized, and its award period has ended. It stays in the cabinet permanently. |

The list reads only `badge_awards` rows, so a grade promotion, a school transfer or a removed school membership cannot change it. The SQL test proves this by transferring and promoting a learner and comparing the cabinet before and after.

## Slice D: the passport screens

- `/student/passport`: the signed-in learner's own passport. `/parent/passport`: a learner picker limited to children whose link allows viewing progress, then the same view. Both use `AcademicPassportScreen` and the wrapper `academicPassport`; the database still decides who may read.
- Two sections: **Levels and schools** (newest first, current or past, how it was verified, why it ended) and **Highest badge in each area** (confirmed badges only). Totals sit above them.
- Behind `flags.league_academic_passport_v1`: with the flag off both pages show a plain "not switched on yet" message and the navigation links are hidden. The database function raises `QB_FEATURE_DISABLED` independently.
- The screen says it is the first part of the passport; subject history, growth and sharing come later. Badge art is still the design-preview `QBadge`.

### Not verified (slice D)

Static render tests only; the effect paths (flag off, load, error, parent picker) are not exercised by a test and the screens were not opened in a browser, because the passport function is not applied to Preview yet. Phone-width layout is unchecked.

## What is not in this slice (later Phase 10 slices)

Current milestone targets, the academic passport, the badge education experience, achievement notifications, authorized social sharing, credential verification and the Hall of Fame. Each needs its own flag and consent decisions; none is started. The test "private achievements cannot be shared" and "verification identifiers cannot expose private learner data" belong to the sharing and verification slices.

## Not verified

Tested on isolated PostgreSQL with stand-in badge tables (columns only, no foreign keys); the real registry migration is covered by its own contract test, so integration of the two is not proven by a single database run. No screen exists, so nothing was looked at in a browser. Nothing was applied to Preview or Production.

## Slice B: the screens

- `/student/trophies`: the signed-in learner's own cabinet. `/parent/trophies`: a learner picker limited to children whose link allows viewing progress, then the same shelves. Both use the `TrophyCabinetScreen` component and the wrapper `trophyCabinet`; the database still decides who may read.
- Shelves, in order: Current, Past terms, Replaced, Withdrawn. Only non-empty shelves show. Badge totals sit above them. A note appears when the 200-badge window is shorter than the full history.
- Behind `flags.league_trophy_cabinet_v1`: with the flag off both pages show a plain "not switched on yet" message and the navigation links are hidden. The database function raises `QB_FEATURE_DISABLED` independently.
- The withdrawal reason is never shown (the reader does not return it).
- Badge art is the existing design-preview `QBadge`, and the screen says so. Final artwork is not part of this slice.

### Not verified (slice B)

Static render tests only; no DOM test environment is installed, so the effect paths (flag off, load, error, learner picker) were not exercised by a test, and the screen was not opened in a browser because the cabinet function is not applied to Preview yet. Phone-width layout is unchecked.
## Slice C: the academic passport, first part

- `public.league_academic_passport(p_learner)`: read only, behind `flags.league_academic_passport_v1` (the database also needs `flags.league_hierarchy` and `flags.league_badge_issuance`). Same readers as the cabinet: the learner, an administrator, or a consented guardian.
- **Levels**: the learner's enrolment ledger rows, newest first (level, section, school name, dates, current or ended, verification, end reason). **Highest by scope**: the best finalized badge in each scope; revoked and superseded awards never count.
- Not returned: who made a change, how an enrolment was created, class or market internals, any revocation reason, other learners.
- The TypeScript wrapper is `academicPassport` in `lib/api/league.ts`. No screen in this slice.
- Still to come for the passport: subject mastery history, practice and competition activity, academic growth, curriculum coverage, completed interventions and historical rankings; then sharing and verification.

### Not verified (slice C)

Tested on isolated PostgreSQL with stand-in accounts, schools and badge tables (the enrolment ledger is the real one from the hierarchy migration). The real badge registry migration was not run in the same database. No screen exists, nothing was looked at in a browser and nothing was applied to Preview or Production.

## Slice E: subject mastery history

- `public.league_passport_mastery(p_learner)`: read only, behind `flags.league_passport_mastery_v1` (the database also needs `flags.league_hierarchy` and `flags.league_scoring_results`). Same readers as the cabinet and passport.
- For each **finished** term: the latest stored overall mastery result, shown only if it is OFFICIAL, and each subject's mastery, accuracy, coverage and counted/required questions. A subject without enough evidence shows no mastery, only its accuracy so far.
- Shown as a "Subject history" section of `/student/passport` and `/parent/passport` when the switch is on. If it fails to load, the rest of the passport still shows.
- **Owner decision**: turning this on lets learners and consented guardians see official results of finished terms. Stored results (M6) are created by administrators only, so nothing appears until an administrator has stored an official result.
- Not returned: policy version, hash, fingerprint, who worked it out, revision reasons, per-topic detail, time figures, other learners.

### Not verified (slice E)

Tested on isolated PostgreSQL with a stand-in `index_results` table; the real table and its append-only trigger were not run in the same database. Static render tests only for the screen, and nothing was opened in a browser. Nothing was applied to Preview or Production.

## Slice F: practice and competition activity

- `public.league_passport_activity(p_learner)`: read only, behind `flags.league_passport_activity_v1` (the database also needs `flags.league_hierarchy` and `flags.league_evidence_ledger`). Same readers as the cabinet and passport.
- Per term and kind of activity (practice, assignments, competitions, mock exams): answered, correct, incorrect, skipped, accuracy and days active, from the evidence ledger. **A record of activity, not a score**: no policy applied, never used for ranking.
- Rows an integrity review has flagged or excluded are left out without any mark, so the learner is not shown a review state. This is a default taken here; tell me if you want them shown or counted separately.
- Shown as a "Practice and competition activity" section of `/student/passport` and `/parent/passport` when the switch is on. If it fails to load, the rest of the passport still shows.
- Not returned: source, reference, question, response times, review reasons, other learners.

### Not verified (slice F)

Tested on isolated PostgreSQL with stand-in ledger and status tables; the real tables and their append-only triggers were not run in the same database. Static render tests only for the screen, and nothing was opened in a browser. Nothing was applied to Preview or Production.

## Slice G: growth between terms

- `public.league_passport_growth(p_learner)`: read only, behind `flags.league_passport_growth_v1` (the database also needs `flags.league_hierarchy` and `flags.league_scoring_results`). Same readers as the cabinet and passport.
- For each pair of finished terms with a stored official growth result: the later term, the earlier baseline, the two overall mastery figures and the change in percentage points, exactly as stored. A fall is shown as a negative change.
- Shown as a "Growth between terms" section of `/student/passport` and `/parent/passport` when the switch is on. If it fails to load, the rest of the passport still shows.
- **Owner decision**: as for slice E, turning this on lets learners and consented guardians see stored official results. Nothing appears until an administrator has stored a growth result.
- Not returned: policy version, hash, fingerprint, who worked it out, revision reasons, per-subject detail, other learners.

### Not verified (slice G)

Tested on isolated PostgreSQL with a stand-in `index_results` table; the real table and its append-only trigger were not run in the same database. Static render tests only for the screen, and nothing was opened in a browser. Nothing was applied to Preview or Production.

## Slice H: next milestones and locked or achievable badges

- `public.league_milestones(p_learner)`: read only, behind `flags.league_milestones_v1` (the database also needs `flags.league_hierarchy`, `flags.league_badge_issuance` and `flags.league_scoring_results`). Same readers as the cabinet. Rules in `ALGORITHM_GUIDE.md` 11.2T.
- Shown on `/student/trophies` and `/parent/trophies` as "Next milestones" and "Locked and achievable" below the shelves. With the switch off nothing is asked and nothing is added. If it fails to load, the cabinet still shows.
- **Owner decisions assumed** (OD-31): no live rank; progression at the current level; Top 3 and first place after the Top 10; open remediation topics as "verified deficiency"; personal best at the current level; national subject badge locked.
- Still to come: achievement notifications, sharing, verification, Hall of Fame.

### Not verified (slice H)

Real hierarchy and badge registry migrations, but stand-in stored results, curriculum and remediation tables. Static render tests only; nothing was opened in a browser. The migration was not applied to Preview or Production.

## Slice I: the "How Q-Badges work" page

- `/student/badges-guide`, and the same page at `/parent/badges-guide` because sponsor and administrator guardians cannot open student pages. Linked from both trophy cabinets.
- Behind `flags.league_badge_guide_v1` (screens only, no migration): off means no link and a plain "not switched on yet" message.
- Fixed text from plan sections 15 to 18; reuses the design-preview `QBadge`.
- Not built: the six-screen onboarding sequence of plan 18.1, a link from the public leaderboard (another batch's screen), achievement notifications.

### Not verified (slice I)

Static render tests only; not opened in a browser, phone width unchecked, wording not reviewed by the owner, a teacher or a child.
