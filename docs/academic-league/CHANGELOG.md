# Academic League programme changelog

## 2026-12-11, re-marking, subject badges, honours, certificates, notices, insights and the League design (all OFF)

Migrations `20261219010000` to `20261219050000` and their screens, plus a learner insights screen and the look of the supplied League prototype behind `flags.league_design_v1`. Not applied anywhere.

## 2026-12-10, account menu (OFF)

Behind `flags.account_menu_v1` ("Clean menus"): the side menu is grouped under headings that open and close; Academic League links move into a dropdown at the top right, with Account, Help (guides and support) and Sign out; parent learner insights and the published leaderboard get a link. Screens only, no migration.

## 2026-12-10, results console (OFF)

Migration `20261218010000_league_results_console.sql` and `/admin/league/results`: work stored results out from the application, and withdraw a faulty question so it stops counting. Behind `flags.league_results_console_v1`. Not applied anywhere.

## 2026-12-10, badge sharing and checking (OFF)

Migration `20261217010000_league_badge_verification.sql` and the screens: share one badge, check it at `/verify-badge` without signing in, no name shown. Behind `flags.league_badge_verification_v1`. Not applied anywhere.

## 2026-12-10, badge notices (OFF)

Migration `20261216010000_league_badge_notices.sql`: one notification to the learner per badge issued, behind `flags.league_badge_notices_v1`. Not applied anywhere.

## 2026-12-10, short tour for learners (OFF)

`/student/league-start`: the six-step introduction, behind `flags.league_onboarding_v1`. Screens only, no migration.

## 2026-12-10, publication safeguards and revoke

Migration `20261215010000_league_publication_safeguards.sql`: published boards show a first name and initial for everyone, are re-checked for consent and erasure when read, and can be taken down. The badge registry can revoke an award (with the issuing switch on). Not applied anywhere.

## 2026-12-10, issue badges from stored results (OFF)

Added `/admin/league/badges/issue` and migration `20261214010000_league_badge_issue_run.sql`: the database ranks a class, school, region or the market from official results of a finished term and issues through the registry. Behind `flags.league_badge_issuing_v1`, default off. Not applied anywhere.

## 2026-12-10, badge issue fix

No badge could be issued: `league_badge_qualify_preview`, which `league_badge_issue` calls, failed with `column reference "scope" is ambiguous`. Migration `20261213010000_league_badge_qualify_fix.sql` renames the variable, with a rollback and an isolated-PostgreSQL test that issues a badge. No rule, flag or permission changed. Not applied anywhere yet. No screen issues badges yet.

## 2026-12-12, Phase 11 screens (OFF)

Added the administrator integrity review page and the learner and parent "Ask for a review" pages, behind `flags.league_integrity_v1`. No migration, rule or flag changed. Static-render tests only; not opened in a browser.

## 2026-12-12, Phase 11 integrity and disputes (OFF)

Added migration `20261212010000_league_integrity.sql` (M9), its rollback and an isolated-PostgreSQL test. The new `flags.league_integrity_v1` switch is off by default and also needs the hierarchy and evidence ledger flags. Administrators get a review queue, holds that stop badge issue and leaderboard approval and publication, and an append-only trail; a learner or consented guardian can ask for a review. No screen yet, nothing applied. Defaults are OD-32. Found, not fixed: badge issue fails on default PostgreSQL (`PHASE_11_INTEGRITY.md`).

## 2026-12-10, Phase 10 slice I badge guide page (OFF, screens only)

Added the "How Q-Badges work" page at `/student/badges-guide` and `/parent/badges-guide`, with a link from each trophy cabinet, behind the new `flags.league_badge_guide_v1` switch (off by default). The text is fixed and reads no learner data. No database change.

## 2026-12-10, Phase 10 slice H next milestones (OFF)

Added migration `20261210110000_league_milestones.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_milestones_v1` switch is off by default and also needs the hierarchy, badge registry and stored-results flags. `league_milestones` says which badges are earned, achievable or locked and what to aim for next, from the learner's own confirmed badges and official results; it shows no live rank. The trophy cabinet gains "Next milestones" and "Locked and achievable" sections when the switch is on. The migration has not been applied to Preview or Production. Assumptions are recorded as OD-31.

## 2026-12-10, public leaderboard page (OFF)

Reworked `/league`, the page over the Phase 08 readers: the public site header and footer, market, level and category filters kept in the address (back button included), a table of exactly what the reader returns, a signed-in learner's own rank or a plain "you are not listed", and a market claim that does not present participants as a national sample. While the switch is off the page shows only "not available yet" (before, it still drew the filters). The page now asks search engines not to index it. No migration, function, flag or permission changed. Region, district and school filters are not offered because the readers do not support them. Risk R-41 records three points to settle before the switch is turned on.

## 2026-12-10, leaderboard publication screen (OFF)

Added `/admin/league/publication` to prepare, check, approve and publish public leaderboard snapshots, and migration `20261211020000_league_publication_admin_reads.sql` (two administrator-only reads, rollback and isolated-PostgreSQL test that also runs the real lifecycle for the first time). Everything stays behind the existing `flags.league_public_leaderboard_v1`, which is off. The link on the setup page appears only when it is on. The migration has not been applied anywhere.



## 2026-12-09, migration register brought up to date (docs only)

The owner ran the migration fingerprint on Preview and Production: every League migration, M1 to M17, reports `ok`. The register's "not yet applied anywhere" notes were stale and now say so (new section 2A). Applying a migration does not switch a feature on; every League switch is still off until the owner sets it. No code, migration or flag changed.

## 2026-12-09, Phase 10 slice G passport growth section (OFF)

Added migration `20261209050000_league_passport_growth.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_passport_growth_v1` switch is off by default and also needs the hierarchy and stored-results flags. `league_passport_growth` reads the stored official growth results (the change in overall mastery between two finished terms) and the two figures they came from; nothing is computed or written. The two passport screens gain a "Growth between terms" section when the switch is on. Turning it on lets learners and consented guardians see stored official results, so it follows the owner's decision on releasing results.

## 2026-12-09, Phase 10 slice F passport practice and competition activity (OFF)

Added migration `20261209040000_league_passport_activity.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_passport_activity_v1` switch is off by default and also needs the hierarchy and evidence ledger flags. `league_passport_activity` counts, per term, what the learner answered in practice, assignments, competitions and mock exams, from the evidence ledger. It is a record of activity, not a score, and rows under integrity review are left out without a mark. The passport screens gain a "Practice and competition activity" section when the switch is on.

## 2026-12-09, Phase 10 slice E passport subject mastery history (OFF)

Added migration `20261209030000_league_passport_mastery.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_passport_mastery_v1` switch is off by default and also needs the hierarchy and stored-results flags. `league_passport_mastery` reads the stored official overall result of each finished term and the per-subject figures kept with it; nothing is computed or written. The two passport screens gain a "Subject history" section, shown only when the switch is on. Turning it on lets learners and consented guardians see official results, so it follows the owner's decision on releasing results.

## 2026-12-09, Phase 10 slice D academic passport screens (UI only)

Added `/student/passport` (the learner's own passport) and `/parent/passport` (a learner who has allowed the parent to see progress), reusing the slice C reader `league_academic_passport`. The screens list levels and schools newest first and the highest confirmed badge per scope, and show a plain "not switched on yet" message while `flags.league_academic_passport_v1` is off; the navigation links appear only when it is on. No migration, no new function, no permission change. Also corrected the totals row of the trophy cabinet to use the real grid class `cols-4`.

## 2026-12-09, Phase 10 slice C academic passport, first part (OFF)

Added migration `20261209020000_league_academic_passport.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_academic_passport_v1` switch is off by default and also needs the hierarchy and badge registry flags. `league_academic_passport` returns a learner's level and school history (from the append-only enrolment ledger) and the highest finalized badge in each scope, to the learner, a consented guardian or an administrator only. Read only: nothing is written; no screen, sharing or verification yet; mastery history, activity, growth, coverage, interventions and historical rankings are later slices. No Preview or Production database was changed by the agent.
## 2026-12-09, Phase 10 slice B trophy cabinet screens (UI only)

Added `/student/trophies` (the learner's own cabinet) and `/parent/trophies` (a learner who has allowed the parent to see progress), reusing the slice A reader `league_trophy_cabinet`. Badges sit on shelves by state (current, past terms, replaced, withdrawn), each with scope, rank, term and award date. The screen is shown and linked only while `flags.league_trophy_cabinet_v1` is on; the navigation links are hidden otherwise. No migration, new RPC or permission is added, and no revocation reason is shown. Badge artwork is still the design-preview `QBadge`. No Preview or Production database was changed by the agent.

## 2026-12-09, Phase 10 slice A learner trophy cabinet (OFF)

Added migration `20261209010000_league_trophy_cabinet.sql`, its rollback and an isolated-PostgreSQL test. The new `flags.league_trophy_cabinet_v1` switch is off by default and also needs the hierarchy and badge registry flags. `league_trophy_cabinet` returns a learner's own badge history (learner, consented guardian or administrator only), with active titles kept apart from archived, revoked and superseded awards; promotions and transfers never change it. Read only: nothing is written, no screen, no sharing or verification yet. No Preview or Production database was changed by the agent.

## 2026-12-08, Phase 09D assigned-class teacher scope (OFF)

Added migration `20261208060000_league_teacher_dashboard.sql`, rollback and contract coverage for teacher-assigned Academic League class insights. The new `flags.league_teacher_dashboard_v1` switch is off by default and depends on the verified school dashboard chain. Teachers can read aggregate metrics only for active classes whose `teacher_user_id` is their signed-in account; the existing school aggregate reader remains the single scoring implementation. No learner IDs, raw answers or public rankings are returned. No Preview or Production database was changed by the agent.

## 2026-12-08, Phase 09C teacher class insights (UI only)

Added `/teacher/league`, reusing the Phase 09B verified school aggregate reader. Teachers can choose an authorized school, period and class view; the screen shows only cohort counts and marks-based accuracy. No migration, new RPC or permission is added, and the feature remains behind `flags.league_school_dashboard_v1`. No Preview or Production database was changed by the agent.

## 2026-12-08, Phase 09B school aggregate insights (OFF)

Added migration `20261208050000_league_school_dashboard.sql`, rollback, contract coverage and the school route `/school/league`. The default-off `flags.league_school_dashboard_v1` reader is available only to verified staff of the requested school (or an administrator), filters by period, class and level, and returns cohort counts and marks-based accuracy without learner IDs, raw answers or public ranking rows. No existing school performance contract is changed. No Preview or Production database was changed by the agent.

## 2026-12-08, Phase 09 learner insights foundation (OFF)

Added migration `20261208040000_league_dashboard_insights.sql`, rollback, SQL contract coverage and the parent route `/parent/league`. The default-off `flags.league_dashboard_insights_v1` switch composes the existing authorized descriptive, time, mastery, indices and growth readers into one period-based aggregate response for the learner or a consented guardian. The browser never reads raw evidence or result tables, and no teacher, school, public ranking or export view is included in this package. No Preview or Production database was changed by the agent.

## 2026-12-08, Phase 08 published leaderboard foundation (OFF)

Added migration `20261208030000_league_publication_foundation.sql`, rollback, contract coverage and the public `/league` shell. Administrators prepare, approve and publish a bounded snapshot from official stored results; minor display is filtered by the existing granted learner-consent record, and the public reader returns no learner IDs, schools or raw assessment data. The page supports market, level and category navigation, Top 40 with tied-boundary rows, Elite 10 treatment, empty/loading/error states and a signed-in learner's own published rank. `flags.league_public_leaderboard_v1` is false by default. Rising Stars, subject boards and rank movement remain explicitly unimplemented until their authoritative result contracts and OD-13/legal details are closed. No Preview or Production database was changed.

## 2026-12-08, Phase 07 badge qualification and registry (OFF)

Added the private badge definition, award and append-only event registry, plus deterministic administrator qualification, idempotent issuance and explicit revocation functions. `flags.league_badge_issuance` is false by default and depends on the approved design and stored ranking-result chain. The administrator registry review is at `/admin/league/badges/registry`; there is no public badge display, automatic revocation, or browser-side eligibility decision. No Preview or Production database was changed.

## 2026-12-08, Phase 06 Q-Badge visual foundation (OFF, marked placeholders)

Added the repository design-token source at `design-system/tokens.json`, a pure deterministic Q-Badge presentation contract, and an administrator-only gallery at `/admin/league/badges`. The gallery covers neutral contender/unranked states, 16 material and rank-colour combinations, Elite 10 and championship-star variants, light/dark treatments, and reduced-motion-safe markup. `flags.league_badge_design_v1` is seeded false and does not issue, store, publish or attach a badge to any learner. Final artwork, qualification and issuance remain Phase 06/07 owner review items; no hosted database was changed.

## 2026-12-07, Phase 05 bundled administrator package (institutional aggregation, OFF)

Added migration `20261206030000_league_institutional_aggregation.sql`, rollback and isolated PostgreSQL coverage for a bounded administrator reader over verified school, region and class cohorts. It combines the existing eligible individual preview with an administrator rankings route at `/admin/league/rankings`, using official stored results, verified enrolments as the denominator, participation coverage and provisional labels. The new `flags.league_institutional_aggregation` switch is false by default and depends on the existing ranking-preview chain. No public board, notification, badge, certificate, recomputation or hosted database change is included.

## 2026-12-06, Phase 04 slice Q (assignment-aware remediation, OFF)

Migration 20261205090000 adds a private append-only history, administrator refresh and counts, and the default-off remediation flag. The owner selected OPEN, ASSIGNED, IMPROVING, RESOLVED and REOPENED. The isolated tests cover the transitions, permissions, disabled flags, assignment targets, event immutability, profile erasure and rollback. See algorithm guide sections 11.2K and 12.6K. Hosted validation is pending.

## 2026-12-06, Phase 04 slice P (deficiency detection and recommendations for administrators, counts first, OFF, no table, nothing written)

Added: migration `20261205080000_league_curriculum_deficiency.sql` and rollback, test `lib/core/league-curriculum-deficiency-sql.test.ts`, flag `flags.league_curriculum_deficiency` (seeded false), two administrator functions and their helpers: `league_curriculum_deficiencies` (one learner: deficiencies, gaps in evidence, and the practice each deficiency points to) and `league_curriculum_deficiency_counts` (counts only, names no learner, fixed sample). A deficiency needs a `DEVELOPING` state and an accuracy below the deficiency line; too little evidence is a gap in evidence, never a deficiency; a recommendation is a fixed object built from the question bank and a node with no bank question is not recommended. Both calls are `STABLE` and write nothing, not even an audit row. Guide section 11.2J, sample records 12.6J, flag 17. Not proven: real curriculum, bank and evidence; cost over a market; any page.

## 2026-12-05, Phase 04 slice O (evidence sufficiency and coverage per curriculum node, OFF, one private append-only table)

Added: migration `20261205070000_league_curriculum_sufficiency.sql` and rollback, test `lib/core/league-curriculum-sufficiency-sql.test.ts` (39 tests; 119 deliberate breakages of the migration and its rollback were tried, 12 first survived, 4 were real gaps and are now caught (an independent share exactly at the threshold, an answer with no marks available, the order of the children, the subject named on a node), and the other 8 are equivalent: a version-number check no caller can reach, a table revoke the schema grant covers, two helper revokes the same grant covers, the defaults merged again on read, a left join over complete data, counting questions by distinct ledger id, and an indicator filter that differs only for a node below an indicator), the flag `flags.league_curriculum_sufficiency` (seeded false; also in Admin, Feature switches), guide section 11.2I with sample records 12.6I. Three administrator functions: `league_curriculum_sufficiency(version, learner, period, node, on)` gives each node one level at a time a state (`INSUFFICIENT_EVIDENCE`, `DEVELOPING` or `VERIFIED`) from its evidence (distinct questions, distinct days, accuracy, independent share) and the coverage of the learning indicators below it; `league_curriculum_thresholds_set` appends a new version of the thresholds with a reason and a date, and `league_curriculum_thresholds_get` reads the version in force. The defaults are the proposed OD-29 numbers (3 questions, 2 days, 80 per cent, independent share not required, deficiency 50 stored for slice P); they are a versioned setting apart from the scoring policy, so changing them needs no code change and moves no scoring fingerprint. One correct answer never verifies (no minimum below 2 questions); a node with no evidence is `INSUFFICIENT_EVIDENCE` with no accuracy, never zero. No deficiency and no recommendation yet (slice P). No page. No change to any existing function (a test compares every one byte for byte). Not applied anywhere; the real curriculum was not looked at (R-38).

## 2026-12-05, Phase 04 scope note (documentation only, nothing is built)

Added: `PHASE_04_SCOPE.md` (the nine plan tests placed in slices N to Q; what the hierarchy, the evidence and the remediation flow already give and do not give), two proposed decisions in the decision register (OD-29, the thresholds for sufficient evidence and verified; OD-30, indicators that share a question) and four risks (R-37 to R-40). No migration, no code, no flag. Slice O waits for the owner's answer on OD-29; slice N does not.

## 2026-12-05, Phase 04 slice N (the curriculum drill-down reader and the shape report, OFF, one empty private table)

Added: migration `20261205060000_league_curriculum_drilldown.sql` and rollback, test `lib/core/league-curriculum-drilldown-sql.test.ts` (30 tests; 93 deliberate breakages of the migration and its rollback were tried, 30 first survived, 23 were real gaps and are now caught, and the other 7 are equivalent: a depth tie no data can make, an error code, a cycle guard the depth cap makes moot, an inner join over complete data, a null-node filter, and two revokes the schema grant already covers), the flag `flags.league_curriculum_drilldown` (seeded false; also in Admin, Feature switches), guide section 11.2H with sample records 12.6H. Two administrator functions: `league_curriculum_drilldown(version, learner, period, node, limit)` opens a learner's evidence one level at a time (subject, strand, sub-strand, topic, indicator) with every node equal to its own answers plus its children, and `league_curriculum_shape(version, period)` counts what the curriculum below the required subjects looks like. A subject's in-sample figures equal the subject mastery of slice J; no evidence is a null accuracy, never zero; the empty table `question_indicator_links` lets a question be listed under further indicators without adding to any total (OD-30, proposed). No page, no state such as verified (slice O, needs OD-29), no change to any existing function (a test compares every one byte for byte). Not applied anywhere; the real curriculum was not looked at (R-38).

## 2026-12-05, Phase 03 slice M mutation checks (tests only, nothing changes in the database or the app)

Added: five tests to `lib/core/league-scoring-review-sql.test.ts` (now 30) and a stronger assertion in the content-check test. 93 deliberate breakages of the migration and its rollback were tried; 17 first survived. Thirteen were real gaps and are now caught: dropping the content problems, comparing with a result of another version, period or baseline, comparing with the oldest revision instead of the newest, ignoring a changed status or value when the inputs are the same, counting provisional learners as official, showing reason counts for indices that have none, dropping the version number or the baseline from the answer, listing blueprint subjects in the wrong order, and losing the empty search path. Four are equivalent and left alone: the dry run's own market filter on the ledger (a period belongs to one market, so the period filter already does the work), the untimed count for QCOI (the aggregate already hides it), the growth counted-answers key (null for growth either way) and the extra revoke from `anon` (revoking from `public` already covers it). Not applied anywhere.

## 2026-12-05, Phase 03 slice M (the administrator scoring dry run and the methodology page, OFF, no new table)

Added: migration `20261205050000_league_scoring_review.sql` and rollback, test `lib/core/league-scoring-review-sql.test.ts` (25 tests), `lib/league/methodology.ts` with `lib/league/methodology.test.ts` (13 tests), `components/league/ReviewCards.tsx` with its component test, the page `/admin/league/scoring` (linked from `/admin/league`), API wrappers and plain-word error messages for the dry run, a feature switch entry for `flags.league_scoring_review`, release-kit parts, section 11.2G of `ALGORITHM_GUIDE.md` with sample records 12.6G produced by the guide test, a slice M section in `APPLY_LEAGUE.md`, the migration added to Group 6 of `APPLY_LEAGUE_POWERSHELL.md`, risk R-36 and decision OD-28. `league_scoring_dry_run(version, period, baseline, limit)` is for administrators only, works on any version (a draft included), is declared STABLE so it can write nothing, and returns counts only: official and provisional learners per index, what holds them back by subject, counted answers and those with no stored time (the R-35 limit), the growth refusals by reason, what storing would add, revise or leave alone, and whether the question bank can fill the blueprint. Tests compare what it predicts with what the stored-results call then does. The methodology page is written from the policy version in plain words by a pure generator whose defaults are compared with the database's. Not applied to Preview or Production, not looked at in a browser, and the cost of a whole market is unmeasured (use the limit on Preview first). Nothing is shown to a learner, teacher or parent.
## 2026-12-05, Phase 03 slices K and L (the other indices, growth, and stored results with revisions and ranking keys, OFF, one new private table)

Added: migrations `20261205030000_league_scoring_indices.sql` (slice K) and `20261205040000_league_scoring_results.sql` (slice L) with their rollbacks, tests `lib/core/league-scoring-indices-sql.test.ts` (57 tests; 203 changed copies of the migrations were tried and 190 were caught, the other 13 cannot change any result) and `lib/core/league-scoring-results-sql.test.ts` (50 tests), feature switch entries for `flags.league_scoring_indices` and `flags.league_scoring_results`, release-kit parts, sections 11.2E and 11.2F of `ALGORITHM_GUIDE.md` (the indices, the growth refusals, the stored table, revisions, the ranking keys) with a worked sample (12.6F) produced by the guide test, slice K and L sections in `APPLY_LEAGUE.md`, the two migrations added as Group 6 of `APPLY_LEAGUE_POWERSHELL.md`, risks R-34 and R-35, and decisions OD-26 and OD-27. Slice K adds two policy parameters (`practice_evidence`, `competition_evidence`) through the slice H hooks and works out, on request and storing nothing, QPI (practice), QCI (competition), QCOI (coverage of the QMI evidence) and QGI (growth in percentage points between two periods, under one version, refused for the same period, a baseline that is not first, or a change of level) beside QMI, each on its own and never merged. Slice L adds one private append-only table, `quizbox_league.index_results`, and four administrator functions: `league_results_compute` (stores the indices of a period under an approved version; the same inputs store nothing, a changed input stores a new revision and needs a reason), `league_results_read`, `league_results_order` (the ranking keys: value, then total counted time, then the completion date, equal keys sharing a rank) and `league_results_verify` (the reprocessing test, writing nothing). Nothing is shown to a learner, published or ranked across a cohort. The three hook functions of slice H are redefined by slice K; the rollback puts them back exactly as slice I left them (a test proves it). Only the two flags are seeded.

## 2026-12-05, Phase 03 slice J (the counted sample, subject mastery and QMI, OFF, nothing seeded, nothing stored)

Added: migration `20261205020000_league_subject_mastery.sql` and rollback, test `lib/core/league-subject-mastery-sql.test.ts` (50 tests), a feature switch entry for `flags.league_scoring_mastery`, release-kit parts, section 11.2D of `ALGORITHM_GUIDE.md` (blueprint and quota, sample, accuracy and coverage, QMI, time re-clamp, the 5A.5 fixture, limits) with a worked sample (12.6E) produced by the guide test, a slice J section in `APPLY_LEAGUE.md`, risk R-33, decision OD-25 and OD-19 built. Thirteen functions (nine private) and four readers: `league_mastery_for` (the learner, an administrator or a guardian with consent), `league_mastery_preview` (any version, a draft included), `league_mastery_blueprint` (the topics and the quota of each) and `league_mastery_report` (counts only). The blueprint divides the sample over the topics of each required subject, the remainder going to the topics with the largest bank; the sample is each learner's most recent counted rows per topic up to the quota; a subject's accuracy is always shown with its coverage and is official only when coverage reaches the policy threshold; QMI is the weighted mean of the subject figures as shown and is empty unless every required subject is official and the weights add to 100. Time is re-clamped to the policy bounds for the later ranking keys and is never part of a score. Nothing is stored, ranked or shown to a learner. With the defaults of slice I no answer counts yet, so no learner has a mastery or QMI until independence is recorded or a cut-off date is set. Not applied to Preview or Production.

## 2026-12-05, Phase 03 slice I (which evidence counts, OFF, nothing seeded)

Added: migration `20261205010000_league_scoring_eligibility.sql` and rollback, test `lib/core/league-scoring-eligibility-sql.test.ts` (59 tests, mutation-tested), a feature switch entry for `flags.league_scoring_eligibility`, release-kit parts, section 11.2C of `ALGORITHM_GUIDE.md` (four policy parameters, the eight reasons in order, the repeat rule with its formula, scope, who can read it) with a worked sample (12.6D) produced by the guide test, a slice I section in `APPLY_LEAGUE.md`, risk R-32, and decisions OD-07, OD-15 and OD-16 (confirmed) and OD-24. One function, `eligibility_rows`, decides for every ledger row whether it may count and why not: the review status (flagged, excluded or ineligible blocks; unreviewed does not), the counted source and quality (assignments, mock exams and sponsor competitions by default), assisted evidence never, unknown independence only before a cut-off date, a verified enrolment, a level the policy covers, a question in the bank, and the first answer of a question family only. Three functions read it: `league_eligibility_for` (the learner, an administrator or a guardian with consent), `league_eligibility_preview` (any version, a draft included) and `league_eligibility_report` (counts only). The four parameters join a policy through the extension hooks slice H left, so no check of slice H is copied. Nothing scores anyone and nothing is seeded but one flag. With the defaults no answer counts today (every row written so far has unknown independence): a policy must set a cut-off date, or independence must be recorded, first. Not applied to Preview or Production.

## 2026-12-05, Phase 03 slice H (scoring policy tables, OFF, nothing seeded)

Added: migration `20261204230000_league_scoring_policy.sql` and rollback, test `lib/core/league-scoring-policy-sql.test.ts` (74 tests, mutation-tested), a feature switch entry for `flags.league_scoring_policy`, release-kit parts, section 11.2B of `ALGORITHM_GUIDE.md` (parameters, quota formula, approval, fingerprint, tables) with a worked sample (12.6C) produced by the guide test, a slice H section in `APPLY_LEAGUE.md`, risk R-31, and decisions OD-18 (confirmed) and OD-23. Three private tables (`scoring_policies`, `scoring_policy_versions`, `scoring_policy_events`) and ten functions: an administrator creates a policy, drafts a version with its parameters (50-question sample, 100% coverage, 1 to 300 second time, two decimals, the tie-break order, levels, subjects with weights), runs a dry run that writes nothing and shows the quota of every subject (8 topics give 6 per topic and 2 extra), and a **different** administrator approves it. An approved or rejected version can never be changed or deleted; the effective date must be today or later and after every earlier approved version; the fingerprint is the SHA-256 of the parameters and the date. Any market member can read the version that applies on a date. Nothing is seeded and nothing reads a policy yet, so no figure changes. Not applied to Preview or Production.

## 2026-12-05, Phase 03 slice G1 (server-measured time to finish a question, OFF)

Added: migration `20261204220000_league_question_ttf.sql` and rollback, test `lib/core/league-question-ttf-sql.test.ts` (29 tests), a feature switch entry for `flags.league_time_to_finish`, release-kit parts, section 11.6 of `ALGORITHM_GUIDE.md` rewritten as built with a worked sample (12.6B) produced by the guide test, a slice G1 section in `APPLY_LEAGUE.md`, risk R-30 and decision OD-22 (the owner confirmed formula 5A.4 on 2026-12-05). The time of an answer is the gap to the previous answer of the same attempt, both stamped by the database clock, the first from the attempt's start, clamped to 1 to 300 seconds; the browser's own timer is kept for comparison and never used. Stored per ledger row in a private append-only table `question_ttf`; derived by the live attempt writer in a separate exception block (a failure never touches the ledger rows or the submission; the slice D writer is replaced and the rollback restores it exactly); an administrator backfill derives the times of attempts already in the ledger. Read through `league_time_for` (overall, per subject, per topic, with a disclosure) and, for administrators, `league_time_status` and `league_question_time_stats` (the mean time per question across learners, shown only above a minimum number of learners; not a calibration). Time never changes a score. Not applied anywhere; stand-in tables only; the cost on real traffic is unmeasured.

## 2026-12-04, Phase 03 slice G (descriptive metrics over the ledger, read-only, OFF)

Added: migration `20261204210000_league_descriptive_metrics.sql` and rollback, test `lib/core/league-metrics-sql.test.ts` (24 tests), a feature switch entry for `flags.league_scoring_descriptive`, release-kit parts, section 11.1 of `ALGORITHM_GUIDE.md` rewritten as built with a sample (12.6A) produced by the guide test, a slice G section in `APPLY_LEAGUE.md`, risk R-29 and decision OD-21. `public.league_metrics_for(learner, from, to)` returns one learner's totals, correct, incorrect, unanswered, **aggregate** accuracy as marks over marks with its denominator (the 68.75% fixture), accuracy of answered questions beside it, unique questions and families against repeated answers, active UTC days, sessions, per kind (practice, competition, assessment) and per source, with a disclosure of what was left out, flagged or unlinked. A learner reads their own, a guardian with consent, an administrator any learner, anyone else gets an empty object. No table, trigger, policy or grant of the live app changes; nothing is written. Not applied anywhere; tested on isolated PostgreSQL with stand-ins only, and the reading cost on a large ledger is unmeasured.

## 2026-12-04, the algorithm guide (documents and one test)

Added `ALGORITHM_GUIDE.md`, the living explanation of how the League decides things, for anyone who contests a figure: the pipeline, the guarantees and how each is enforced, every built table with its columns and rules (hierarchy, ledger, status events, revision capture, families, attempt link), the reader decision tables (source, quality, outcome, marks, independence, skip reasons), the formulas of the specified Phase 03 scores (accuracy, sample, coverage, QMI, ranking key, time to finish, growth) with worked numbers, the open decisions that change a figure, the flags and their order, what is not proven, and a rule that every later pull request updates it. Section 12 prints real records produced by the SQL; `lib/core/league-algorithm-guide-sql.test.ts` runs the whole chain on isolated PostgreSQL with two invented learners and asserts them. `HANDOVER.md` and `TEST_REGISTER.md` (T-14) point to it. No migration, flag or behaviour changes.

## 2026-12-04, Phase 03 slice G0 (unanswered questions count as 0, decision OD-17)

Added: migration `20261204200000_league_ledger_unanswered.sql` and rollback, test `lib/core/league-ledger-unanswered-sql.test.ts` (31 tests), release-kit parts, section 11 of `PHASE_02_DESIGN_NOTES.md`, a slice G0 section in `APPLY_LEAGUE.md`, risk R-28. A blank answer, a question of a submitted attempt with no response, and a challenge question with no chosen option are now read as `UNANSWERED`, 0 marks out of their marks, so the ledger has a complete denominator and skipping a hard question cannot raise a score. The three private readers and the backfill preview are replaced (same names and signatures; the preview gains `would_write_unanswered`), `ledger_source_rows()` is now the two readers joined, and a private view links each ledger row to its attempt, assessment and assignment. No table, trigger, flag, policy or grant of the live app changes. Evidence already written keeps what it has; the next backfill apply adds the missing unanswered rows. Not applied anywhere; the real `qb_submit_attempt`, the real tables and the real attempts' question lists were not exercised.

## 2026-12-04, Phase 03 scope and the owner's answers on OD-17 to OD-20 (documents only)

Added `PHASE_03_SCOPE.md` (what Phase 03 must deliver, what Phase 02 gives and lacks, slices G0 to M, risks), decisions OD-17 to OD-20 in the register (OD-17 and OD-19 decided, OD-18 answered with a reading to confirm, OD-20 direction given), and a proposed QuizBox subject formula (section 5A): at most 50 questions per subject over the topics, accuracy and coverage shown together, official only at full coverage, server-measured time to finish as the tie-break only. No code, migration or flag.

## 2026-12-04, Phase 02 slice F (independence of an answer, recorded at the source)

Added: migration `20261204190000_league_response_revisions.sql` and rollback, test `lib/core/league-response-revisions-sql.test.ts` (24 tests), release-kit parts, section 10 of `PHASE_02_DESIGN_NOTES.md`, a slice F section in `APPLY_LEAGUE.md`, risk R-27 and decision OD-16. The code of the live submit and practice path shows there is no hint request (a hint is returned only after the answer) and that `learning_events.hint_used` and `attempt_number` are constants, so the only way an answer can be assisted is to change it after it was graded. A trigger on `public.responses` records exactly that (a count and the first graded outcome, one row only for an answer that was changed), behind `flags.league_response_revisions`, off by default; capture windows record when it was on; the slice D reader now labels ledger rows ASSISTED, INDEPENDENT or UNKNOWN. An administrator report, `league_revision_report()`, gives counts. No existing function, column, policy or grant changes. Not applied anywhere; the real functions and tables were not exercised.

## 2026-12-04, Phase 02 slice E (question families and repetition report, read-only)

Added: migration `20261204180000_league_question_families.sql` and rollback, test `lib/core/league-question-families-sql.test.ts` (13 tests), release-kit part, section 9 of `PHASE_02_DESIGN_NOTES.md`, a slice E section in `APPLY_LEAGUE.md`, and decision OD-15 (how repeated questions are credited, Phase 03). A private view gives each ledger row its question family (the bank's `duplicate_group_id`, else the question itself) and an administrator report counts repeats by learner and family. No existing object changed, nothing written, no new flag. Not applied anywhere; the real question bank was not exercised.

## 2026-12-04, Phase 02 slice D (corrected attempt reader and live writer for attempts)

Added: migration `20261204170000_league_ledger_live_attempts.sql` and rollback, test `lib/core/league-ledger-live-attempts-sql.test.ts` (29 tests), release-kit part, section 8 of `PHASE_02_DESIGN_NOTES.md`, a slice D section in `APPLY_LEAGUE.md`, a feature switch for `flags.league_ledger_live_attempts` (default off). Corrects the slice B assignment reader (R-26: sponsor, mock and practice attempts, attempts with no assignment, answers in `selected_value`) and adds one `AFTER UPDATE OF status` trigger on `public.attempts`, isolated as in slice C. Replaces the slice B preview, apply and reconcile functions (same names and signatures; the reconcile output now has one object per source) and the slice C status function. Not applied anywhere; the real `qb_submit_attempt` and real tables were not exercised.

## 2026-12-04, map of assignment-attempt submission (documents only)

Added `ASSIGNMENT_SUBMIT_MAP.md` (read-only study of every place an assignment attempt is started, saved and submitted, from the migration files and the app code) and risk R-26. Findings: one choke point (`qb_complete_attempt` to `qb_submit_attempt`), so one trigger on `attempts` covers every kind of attempt; grading happens before the status becomes `submitted`; the live functions are copies edited after the files (`core_qb_*`), so the files are not proof of what runs; and the merged slice B reader is too coarse (labels sponsor and mock attempts as ASSIGNMENT, drops attempts without an assignment such as scheduled ones, reads a `selected_value` answer as unanswered). A read-only check for the owner is ready outside the repository (`Content\Academic League\db-checks\league-attempt-map-check.ps1`). No code, migration or flag changed; nothing applied; nothing verified against a live database.

## 2026-12-04, Phase 02 slice C (live writer for challenge submissions)

Added: migration `20261204160000_league_ledger_live_challenge.sql` and rollback, test `lib/core/league-ledger-live-sql.test.ts` (17 tests), release-kit part, section 7 of `PHASE_02_DESIGN_NOTES.md`, a slice C section in `APPLY_LEAGUE.md`, a feature switch for `flags.league_ledger_live` (default off). **The first change to an existing table:** one `AFTER UPDATE OF submitted_at` trigger on `public.challenge_attempts` that writes a submitted attempt's answered questions to the ledger. Isolated so a learner's submission can never fail because of it (exception block, per-attempt rollback, a private failure log, an administrator status function); missed attempts are found by the slice B reconcile and written by its backfill. No existing function, column, policy or grant changed. Same defaults as slice B (OD-07, OD-14 and R-21 still open). Fingerprints regenerated. Not applied anywhere; the real `challenge_submit` was not exercised (the tests use a stand-in that follows its order).

## 2026-12-04, Phase 02 slice B (assignment and challenge evidence into the ledger, backfill only)

Added: migration `20261204150000_league_ledger_adapters.sql` and rollback, test `lib/core/league-ledger-adapters-sql.test.ts` (20 tests), release-kit parts, section 6 of `PHASE_02_DESIGN_NOTES.md`, a slice B section in `APPLY_LEAGUE.md`. A read-only function shapes existing assignment and challenge answers as ledger facts; administrators get a preview (counts), a confirmed batched apply and a reconcile. **Built on the register's recommended defaults, not owner decisions:** an unanswered question is skipped and counted, evidence quality is stored as a fact (CONTROLLED, SELF_PACED, COMPETITION), independence is UNKNOWN, the snapshot comes from the League's own enrolment. No existing table, function, policy or trigger changed; **nothing writes when a learner submits an attempt** (live adapters are a later slice); no flag added (uses `flags.league_evidence_ledger`). The release-kit fingerprints were regenerated to include it. Not applied anywhere and not run on real data.

## 2026-12-04, release-kit fingerprints regenerated (tooling and documents only)

Regenerated `docs/release/db_fingerprint_A.sql` and `_B.sql` in an LF checkout, so they now cover all migrations from 20261020 including the five League migrations (the old ones had not been rebuilt for many migrations). `lib/core/release-kit.test.ts` now accepts the `data-only` status and reads both parts when it checks the PARTIAL and ok logic (a version moves between A and B as migrations are added). Only the two fingerprint files were kept from the generator's output: older SQL parts and the copy list it also rewrites were left unchanged. `APPLY_LEAGUE.md` and `FINGERPRINT_HISTORY.md` updated. No migration, code behaviour or flag changed; nothing applied.

## 2026-12-04, Phase 02 slice A (evidence ledger foundation)

Added: migration `20261204140000_league_evidence_ledger.sql` and rollback, test `lib/core/league-ledger-sql.test.ts` (38 tests), release-kit parts, section 5 of `PHASE_02_DESIGN_NOTES.md`, an apply section in `docs/release/APPLY_LEAGUE.md`. Two private tables (an append-only evidence ledger and an append-only status history), an internal idempotent writer that takes the enrolment snapshot itself, administrator functions to record a review decision and to read counts, and a learner read; flag `flags.league_evidence_ledger` (default off, needs `flags.league_hierarchy`, listed in the administrator feature switches). No existing table, function or policy changed. **No adapter exists, so nothing writes evidence yet.** Independence, evidence quality and unanswered questions are stored as facts; what they are worth for ranking stays with OD-07 and OD-14. Not applied anywhere and not run on real data. Release-kit fingerprints A and B were not regenerated (the Windows checkout has CRLF line endings; they need an LF copy, a separate change).

## 2026-12-04, Phase 02 follow-up and register updates (documents only)

Recorded in the registers what the Phase 02 data profile settled: `RISK_REGISTER.md` R-18 (profile done; ranking rules still need volume and decisions), `DECISION_REGISTER.md` OD-09 (profiling done on Preview and Production, read-only) and OD-07 (adds: does an unanswered question count as evidence), and a new open decision OD-14 (minimum cohort size for showing any ranking, recommended 10). The Production follow-up (#160, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4) found the Q-12 scoring disagreement is not a defect (the 9 attempts concerned have unanswered questions, which are not stored as responses) and that `assessment_results` is an attempt-level summary of 64 rows, not question-level evidence. Preview was not re-run. No code, migration or flag changed; nothing was applied.

## 2026-12-04, Phase 02 data profile of Preview and Production (documents only)

Added: section 5 (measured results) and section 6 (what they mean for Phase 02) in `DATA_AVAILABILITY_ASSESSMENT.md`, and `PHASE_02_DESIGN_NOTES.md` (design inputs for migrations M3 and M4, not a frozen design). The owner ran a read-only profile on Preview and Production; the agent read the aggregate reports (counts and column names only, groups under 10 shown as "<10"). Found: `hint_used` and `attempt_number` are constants on every event in both databases; no event carries a question version; no learner has an institution; only the challenge engine holds competition evidence; no level has 10 learners with events; the scoring smoke check disagrees on 9 of 64 Production and 6 of 23 Preview submitted attempts (not established as a defect). Recorded honestly: the first Preview run went through the pooler and was not enforced read-only (all statements were `SELECT`; the script now sets and checks read-only itself). R-18 is satisfied for Phase 02 design inputs but not closed, because decisions OD-07 and a minimum cohort size are still open; `RISK_REGISTER.md` and `DECISION_REGISTER.md` are not edited here because PR #156 changes them. No code, migration or flag changed; nothing was applied.

## 2026-12-04, decisions on identity and consent for minors (documents only)

Recorded the owner's answers as decision C-14: learners under 18 appear on rankings as first name plus initial, public display needs consent from a parent or a teacher, and it applies to all current markets. OD-08 is marked decided; D-08 notes that the written legal position is not in the repository; R-05 is updated because first name plus initial identifies a child more than the alias-only plan did. New open decision OD-13 lists six details C-14 leaves open (what counts as teacher consent, withdrawal, learners with no parent or school, school shown beside a name, age threshold, ranking inside a class before consent) with a recommendation for each. No code, no migration, nothing applied.

## 2026-12-04, apply guide for Phase 01 (documents only)

Added: `docs/release/APPLY_LEAGUE.md`, the owner's guide to applying the four Phase 01 migrations (Preview first, then Production): order and release-kit parts, read-only checks before and after, the flags, what to expect from the data, how to turn it off and undo it. It records what the Preview rehearsal on 2026-12-04 did and did not prove (the four migrations applied in one rolled-back transaction; administrator and school-staff functions exercised against real Preview tables; nothing kept) and that Production was not read. Found: on Preview, 18 of 24 learners are Basic 4 to 6 and have no active level, so they cannot be enrolled (levels start at B7). Production was then read (read-only): the League is absent, dependencies present, no institutions yet, no `quizbox_interschool` schema, 12 of 54 learners at Basic 4 to 6. No code, migration or flag changed; nothing was applied.

## 2026-12-04, Phase 01 slice D (school-staff roster and screens)

Added: migration `20261204130000_league_school_roster.sql` and rollback (two read-only functions, `league_my_schools` and `league_school_roster`; no table or data change), test `lib/core/league-roster-sql.test.ts` (19 tests), release-kit part, section 10 of `PHASE_01_DESIGN.md`. New page `/league/roster` ("Academic League roster") where verified school staff see a school's learners and enrol, promote, transfer or end enrolments for the ones ticked, with a menu entry for teachers, the school area and administrators (only when `flags.league_hierarchy` is on). `/league` added to the pages every role may open; the database decides who may use it. Changes in a batch are separate database calls and the result names any that failed. Plain-words messages added for every error the League functions raise, with a test that fails if one is missing. **Risk R-25:** with `flags.league_enrolment_sync` on, a staff change that disagrees with the learner's profile can be overwritten by a later sync. Not applied anywhere and not run on real data.

## 2026-12-04, Phase 01 screens, part 1 (administrator setup page)

Added: `/admin/league` ("Academic League setup"): regions and districts, linking schools, academic terms, the backfill of existing learners (check, confirm, create in batches) and the comparison with student profiles. Files: `app/(app)/admin/league/page.tsx`, `components/league/LeagueCards.tsx`, `lib/api/league.ts`, `lib/league/text.ts`, tests. Menu entry under "Markets & organizations", shown only when `flags.league_hierarchy` is on; `league_hierarchy` added to the browser flag list. No migration and no database change: the page only calls the slice A and B functions. School-staff screens (enrol, promote, transfer, end) are **not** built; they need a roster function that does not exist yet (section 9.3 of `PHASE_01_DESIGN.md`).

## 2026-12-04, Phase 01 slice C (enrolments follow the existing flows)

Added: migration `20261204120000_league_enrolment_sync.sql` and rollback, test `lib/core/league-sync-sql.test.ts` (15 tests), release-kit parts, section 8 of `PHASE_01_DESIGN.md`. Deferred triggers on `public.student_profiles` and `public.class_memberships` keep each learner's current enrolment in step; new flag `flags.league_enrolment_sync` (default off, needs `flags.league_hierarchy`; listed in the admin feature switches); administrator function `league_sync_learner`. The backfill plan is now built on one shared derivation (`derive_cohort`). **Changed from slice A:** the learner foreign key on enrolments now cascades and the history guard allows deletion only once the learner's account is gone (reason: section 8.3). No existing function was edited; two triggers were added to two existing tables. Not applied anywhere and not run on real data.

## 2026-12-04, Phase 01 slice B (enrolment backfill)

Added: migration `20261204110000_league_enrolment_backfill.sql` and rollback, test `lib/core/league-backfill-sql.test.ts` (10 tests), release-kit parts, and section 7 of `PHASE_01_DESIGN.md`. Adds one nullable column `basis` to `quizbox_league.learner_enrolments` and three administrator-only functions (`league_backfill_preview`, `league_backfill_apply`, `league_reconcile_report`). Same flag as slice A (`flags.league_hierarchy`, off). No existing table, function or policy changed; no screen reads enrolments yet. **Nothing has been run against real data**: the owner runs the preview on Preview first.

## 2026-12-04, Phase 01 slice A (hierarchy foundation)

Added: migration `20261204100000_league_hierarchy_foundation.sql` and rollback, test `lib/core/league-hierarchy-sql.test.ts`, release-kit parts for the migration, `docs/academic-league/PHASE_01_DESIGN.md`. Flag `flags.league_hierarchy` (default off). No existing table, function or policy changed. Not applied to Preview or Production.

## 2026-12-03, Phase 00 (Discovery, audit and baseline)

Added (documentation only, `docs/academic-league/`):

- `MASTER_IMPLEMENTATION_PLAN.md`: copy of the owner's plan as supplied (2,092 lines), unmodified.
- `EXISTING_SYSTEM_AUDIT.md`, `ARCHITECTURE.md`, `DATA_DICTIONARY.md`, `GAP_ANALYSIS.md`, `DEPENDENCY_REGISTER.md`, `RISK_REGISTER.md`, `DECISION_REGISTER.md`, `MIGRATION_REGISTER.md`, `TEST_REGISTER.md`, `DATA_AVAILABILITY_ASSESSMENT.md`, `PROTOTYPE_REVIEW.md`, `VALIDATION_REPORT.md`, `HANDOVER.md`.

Changed: nothing outside `docs/academic-league/`.
Database: no migrations, no schema change.
Flags: none added.
## 2026-12-06, Phase 04 administrator curriculum console (OFF)

Added the read-only administrator route `/admin/league/curriculum` behind `flags.league_curriculum_console`. It exposes market, approved policy version, reporting period, curriculum level, threshold date and bounded sample controls, then delegates counts and one-learner evidence to the existing guarded database readers. The browser performs no scoring, remediation or threshold writes. The flag depends on the deficiency and remediation switches and remains off by default; hosted enablement and real-data browser verification are pending owner approval.
## 2026-12-06, Phase 05 scope contract (documentation only)

Added `PHASE_05_SCOPE.md`, defining the ranking contract, institutional aggregation fixtures, privacy and cohort gates, proposed slices R-U, acceptance tests and explicit exclusions. No migration, code, flag or hosted setting was changed.
## 2026-12-06, Phase 05 slice R (ranking contract, OFF)

Added the administrator-only `league_results_ranking_contract` reader. It records two-decimal value precision, value/time/completion ordering, shared-rank semantics, the unresolved accommodation guard and the non-public boundary. It writes and recomputes nothing and is closed by default.
## 2026-12-06, Phase 05 slice S (eligible individual ranking preview, OFF)

Added a bounded administrator reader for official stored results by period, policy version, index and verified academic level. It returns counts first, uses the existing deterministic order, exposes learner IDs only, and never publishes or recomputes a result. Subject-level ranking remains explicitly out of scope until stored subject results exist.
