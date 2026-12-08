# Phase 09B: school aggregate insights

The school-facing League view is `/school/league`. Verified school staff can choose an academic period and filter the school cohort by class or level. The database returns learner count, evidence participation, answered/correct/incorrect/unanswered counts, marks-based accuracy, active days and bounded class/level rows.

The reader is restricted by `quizbox_league.staff_of(p_institution)` (or administrator access), uses only `VERIFIED` enrolments that overlap the selected period, and omits evidence whose latest integrity status is `EXCLUDED`. It returns no learner IDs, raw answers, ranking rows or public identities.

`flags.league_school_dashboard_v1` is seeded false and also requires the Phase 09A dashboard, hierarchy, evidence, descriptive and server-time flags. Turning it off changes no stored evidence or results. The existing `qb_school('performance')` contract is unchanged; this is a separate League view.

Verification covers the SQL contract, TypeScript, lint and the production build. The agent does not apply the migration or enable the switch on Preview or Production, and has not claimed an authenticated browser result.
