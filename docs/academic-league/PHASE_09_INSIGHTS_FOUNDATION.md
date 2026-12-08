# Phase 09: learner and guardian insights foundation

## Scope

This package adds the first user-facing Academic League insights surface at `/parent/league`. A guardian can select a linked learner with `can_view_progress`, choose an academic period, and read one aggregate response containing:

- descriptive evidence metrics (answered, accuracy, unique questions and active days);
- database-measured time to finish a question;
- subject mastery and its coverage status;
- QMI/QPI/QCI/QCOI rows when their approved policy has enough evidence; and
- prior-period growth when a comparable period exists.

The learner and an administrator use the same database reader contract. A guardian never gets raw answers, evidence ledger rows, ranking rows or another learner's existence signal.

## Safety and activation

The migration seeds `flags.league_dashboard_insights_v1` false. The database guard also requires the existing hierarchy, evidence ledger, descriptive, time-to-finish, mastery and indices flags. The owner enables the switches only after the underlying League data and policy have been reconciled. Turning the dashboard switch off closes the readers without changing stored evidence or results.

The package does not include teacher or school cohort dashboards, public rankings, exports, notifications or new scoring. Those remain separate Phase 09 work.

## Verification boundary

The SQL contract test checks default-off activation, dependency gates, `sees_all` authorization, aggregate reader composition, grants and rollback coverage. TypeScript and lint run locally. The agent does not apply the migration or enable flags on Preview or Production and has not claimed an authenticated browser result.
