# Gap analysis: QBL-01 to QBL-18 against the repository

Basis: `EXISTING_SYSTEM_AUDIT.md` (revision `890697a5`). "Reuse" means code or schema that can be extended without redesign. Status is one of **None** (nothing relevant), **Partial** (a related capability exists but does not meet the plan), **Adequate** (usable as is). No module is rated Adequate; the closest are QBL-10 and QBL-11 (dashboards exist in simpler form).

| Module | Requirement (plan §4) | What exists today | Gap | Phase | Size |
|---|---|---|---|---|---|
| **QBL-01** Market and academic hierarchy | Market, region, district, school, level, class, enrolment with history | `markets`, `institutions`, `school_directory`, `academic_levels`, `classes`, `class_memberships`, `student_level_history` | Region and district are free text; enrolment has no end dates; no academic periods; no season concept | 01 | L |
| **QBL-02** Unified evidence ledger | One normalised, versioned, idempotent record per assessed question, from every source | `learning_events` (practice and assignments only); four competition stores that do not write to it | Ledger lacks question version, institution and enrolment snapshot, period, policy version, integrity and eligibility status, marks, completion state; `hint_used` and `attempt_number` are hard-coded; four sources to integrate; client-submission idempotency key absent | 02 | XL |
| **QBL-03** Performance engine | QMI, QPI, QCI, QCOI, QGI with versioned, validated policy | `mastery_records` formula (fixed weights, practice-based); `calculateMastery` | New indices; policy table; recompute and backfill; calibration. Existing formula must stay separate from QMI | 03 | XL |
| **QBL-04** Curriculum mastery and deficiency | Drill to learning indicator; distinguish "no evidence" from "weak"; remediation links | Full curriculum tree incl. content standard and learning indicator; `mastery_records` per node; targeted remediation publishing (`20261002120000`); `CurriculumBrowser`/`Cascade` | Node-level mastery uses old formula and no evidence-sufficiency states; no cohort-level deficiency; no multi-mapping attribution rule | 04 | L |
| **QBL-05** Leaderboard engine | Market, region, school, class, subject, individual, growth boards; ties; snapshots | Per-engine ranking only; challenge board `row_number()` (no ties); inter-school `rank()` | New cohort, snapshot and tie-break model; eligibility gates; reproducibility from evidence; growth board needs comparable baseline | 05 | XL |
| **QBL-06** School and regional aggregation | Institutional indices, minimum-sample rules, fairness | `quizbox_stats.snapshots` pattern; `school` pages (`performance`, `classes`, `learners`) | Whole aggregation layer; region/district entities (QBL-01); small-school fairness rule | 05 | L |
| **QBL-07** Q-Badge design system | Bronze/Silver/Gold/Diamond Q × four rank colours, Elite 10, states, accessibility | `AchievementBadge` (generic medal chip); lucide icons; brand logo/mark; prototype `Badges`, `BadgeStates`, `QBadge` artboards | No badge assets, no manifest, no tokens file (`design-system/tokens.json` is cited but missing), no dark-mode treatment; prototype branding is placeholder | 06 | L |
| **QBL-08** Badge qualification and issuance | Rules, lifecycle (earned, defended, lost, revoked), expiry, idempotent issuance | `badge_definitions`, `user_badges`, `xp_transactions` | Lifecycle states, scope (market/region/school), season, evidence reference, revocation | 07 | L |
| **QBL-09** Learner passport | Verified history surviving transfers and grade progression | `student_level_history`, `learner_consent`, `certificates` (inter-school) | Cross-school, cross-year history needs enrolment end dates and snapshot fields; export/share with consent | 10 | L |
| **QBL-10** Parent dashboard | Subject deficiencies, growth, authorised guardian only | `parent/page.tsx`, `parent/schedule`, `account_relationships` (consent, `can_view_progress`), parent learning intelligence RPC | League indices, curriculum drill, rank explanation ("why ranked"); data minimisation for minors | 09 | M |
| **QBL-11** Teacher dashboard | Class and individual weaknesses, remediation | `teacher/gradebook`, `submissions`, `schedule`, `learners`, remediation publishing | Curriculum-weakness heatmap at indicator level (primitive exists), league standing, intervention tracking | 09 | M |
| **QBL-12** School leadership dashboard | Verified institutional performance, comparisons | `school/performance`, `classes`, `learners`, `teachers` | Verified-only indices, trend, subject and level comparison, export | 09 | M |
| **QBL-13** Trophy cabinet and Hall of Fame | Persisted achievements, Elite 10 history | `LeaderboardPodium`, `user_badges` | Cabinet UI, history retention, Hall of Fame rules, privacy controls | 10 | M |
| **QBL-14** Notifications and learner education | Achievement and defend/lose messages; explainers | `notifications`, web-push, cron | Event triggers, copy, quiet hours for minors; explainer content ("how ranking works") | 10 | S |
| **QBL-15** Integrity and disputes | Flags, review, hold, appeal; hidden-until-reviewed | Inter-school disputes and score adjustments; audit log; `qb_is_acceptance_actor` fixtures | Platform-wide integrity signals, review queue, rank holds, appeal workflow, audit of rank changes | 11 | L |
| **QBL-16** Credential registry | Public verification by code; revoke; no personal data leakage | Inter-school `certificates` (public code, issue, verify, revoke functions) | Generalise to badges; privacy-preserving public page; rate limiting; registry ID scheme | 07 | M |
| **QBL-17** Admin and policy management | Versioned scoring and eligibility policy, change control | `platform_settings` flags; admin area (`admin/`); audit logs | Policy tables with effective dates, approval, simulation (dry-run) before activation | 03, 11 | L |
| **QBL-18** Reporting and monitoring | Refresh status, reconciliation, anomaly checks, load | `qb_refresh_*`, `/api/ops/refresh-analytics`, `quizbox_stats.snapshots` | Reconciliation reports (source vs aggregate), freshness display, alerts; no load or e2e tooling | 12 | M |

Sizes are relative effort bands (S, M, L, XL), not estimates in time.

## Cross-cutting gaps

| Gap | Affects | Note |
|---|---|---|
| No end-to-end browser tests, accessibility tests or visual regression | All UI phases | Plan §22 requires them; tooling choice is a dependency (`DEPENDENCY_REGISTER.md` D-06) |
| No psychometric or statistical tooling | QBL-03, 13 | Weights and thresholds need validation data, not opinion (plan §2, §8.4) |
| No design-token source file | QBL-07 and every dashboard | Create or locate `design-system/tokens.json` before Phase 06 |
| Migration chain does not recreate the schema (audit 4.4) | Every migration phase | Obtain the real definitions first |
| Existing competition modules are live features | QBL-02, 05 | Integration must not change their current behaviour while flags are off (`AGENTS.md` §6) |

## Reuse inventory (components and code)

| Asset | Use in the League |
|---|---|
| `components/MasteryBar`, `MasteryRing`, `DistributionBars`, `TrendChart`, `StatCard` | Dashboards (Phases 04, 09) |
| `components/charts/HeatmapChart`, `CalendarNavigator`, `QbPrimitives` (scheduled-UX layer) | Curriculum heatmap and calendar views |
| `CurriculumBrowser`, `CurriculumCascade` | Drill-down navigation |
| `LeaderboardPodium`, `AchievementBadge` | Starting point only; Q-Badge replaces the visual identity |
| Inter-school `certificates` functions | Pattern for credential registry |
| Challenge `challenge_leaderboard` view | Pattern for alias-only public boards |
| `quizbox_stats.snapshots` and refresh functions | Pattern for ranking snapshots |
| `qb_my_roles`, `account_relationships`, `learner_consent` | Authorisation basis for parent and minor data |
| `lib/core/interschool-fixture.ts` | Pattern for the School A/B/C institutional fixture (plan §22) |
