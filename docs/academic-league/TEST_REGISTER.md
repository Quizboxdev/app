# Test register and baseline regression report

## 1. Baseline run

| | |
|---|---|
| Revision | `origin/main` at `890697a5` (PR #146), clean worktree, `node_modules` shared from a prior `npm ci` |
| Date | 2026-12-03 (23:24 to 23:32 UTC) |
| Machine | Windows 11, local developer machine (not CI) |
| Environment | `NEXT_PUBLIC_SUPABASE_URL=https://example-ci.supabase.co`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_ci_dummy` (placeholders, as CI uses). No real keys, no database |
| Not run | `npm ci` (reused existing install), `npm audit` (part of CI's `check`; **not run here**), any live-database or browser test |

| Check | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | **Pass**, 0 errors |
| Lint | `npx eslint .` | **Pass**, 0 errors, 3 warnings (unused variables in three test files) |
| Unit and database tests | `npx vitest run` | **2 failed**, 2620 passed, 119 skipped (2741 tests). 336 files: 328 passed, 2 failed, 6 skipped. 282 s |
| Production build | `npm run build` | **Pass** (exit 0). Compiled with 1 warning group (below). 176 static pages generated |

The 119 skipped tests are the six live-acceptance suites that need real credentials; they were not run.

### Build warning (pre-existing)
`app/api/cron/push/route.ts` imports `web-push` as a default export and the bundler reports "does not contain a default export". The build succeeds. Whether the push cron works at run time was **not tested**.

### Failing tests (both pre-existing on `main`)

| # | Test | Failure | Assessment |
|---|---|---|---|
| 1 | `lib/core/release-kit.test.ts` > "has parts for every migration from 20261020 onward, each small enough to paste" | `docs/release/sql-parts/20261055100000/p3.sql: expected 9014 to be less than or equal to 9000` | **Windows line-ending artifact, not a repository defect.** The committed `p3.sql` is 8907 characters (LF), under the limit. This checkout has `core.autocrlf=true`, which converts it to CRLF (9014 characters) in the working tree. CI runs on Linux and should not see it (CI not inspected). Verified with `git show origin/main:<file> | wc -m` against the working file. Found by the follow-up session and re-checked here |
| 2 | `lib/scheduled-assignments/scheduled-assignments-sql.test.ts` > "records bounded, deduplicated active learning heartbeats and serves parent analytics" | `expected [] to have a length of 1 but got +0` at line 317 (`intel.active_intervals`) | **Probable cause, not proven:** the heartbeat is stamped with the database clock (`now()`), but the test reads a fixed window `'2026-11-29'` to `'2026-12-01'`. Today is 2026-12-03, outside that window. The test would have passed while the date was inside the window. Fix is to make the window relative to the test clock. Not attempted |

Consequence: failure 1 is local to Windows checkouts. Failure 2 is date-dependent and would also fail on Linux, so the CI job `check` is **possibly red on `main` today** (CI result not inspected). Recorded as risks R-12 and R-13 and dependency D-11. Anyone developing on Windows should expect failure 1 locally unless `core.autocrlf` is off or the test normalises line endings.

## 2. Existing test infrastructure (inventory)

| Layer | What exists | Notes |
|---|---|---|
| Unit | Vitest 5, `lib/**/*.test.ts`, plain functions | Fast |
| Database contract | About 92 `*-sql.test.ts` files running the real migrations on in-memory PostgreSQL (PGlite) | Hand-written stand-ins for baseline tables (audit 4.4); long timeouts |
| Migration hygiene | `lib/core/migration-hygiene.test.ts` (search_path pinned, grants explicit, anon allow-list) | Directly constrains new League functions |
| Release kit | `lib/core/release-kit.test.ts` | Currently failing (above) |
| Live acceptance | Six suites, skipped without credentials | Not run in Phase 00 |
| API / route | Route handler tests exist for several areas | Not enumerated |
| End-to-end browser | **None** | Needed for Phases 08 to 10 |
| Accessibility | **None** | Plan §22 |
| Visual regression | **None** | Plan §22 |
| Load / performance | **None** | Plan Phase 12 |
| Security | Row-level security assertions inside SQL tests; `npm audit` in CI | No penetration or authorisation matrix suite |

## 3. League test plan (preview; to be refined per phase)

Tests the plan requires that do not exist yet, mapped to where they will be created. Names are placeholders.

| ID | Test | Phase |
|---|---|---|
| T-01 | Fixture: 68.75% aggregate accuracy reproduces from raw rows | 03 |
| T-02 | Fixture: baseline 52 and current 76 gives 24 percentage-point growth | 03 |
| T-03 | Fixture: School A, B, C ranking with the sample-size gate (A 400 of 500, B, C) | 05 |
| T-04 | Ties share a rank; tie-break order deterministic and stable | 05 |
| T-05 | Every published rank reproducible from evidence rows and policy version | 05 |
| T-06 | Ledger idempotency: replayed submission does not double count | 02 |
| T-07 | Source reconciliation: per-source totals equal ledger totals | 02 |
| T-08 | Authorisation matrix: learner, guardian (linked and unlinked), teacher (own and other class), school admin (own and other school), admin; every League RPC | 05 to 11 |
| T-09 | Minors: public surfaces never expose full name, school or contact | 08, 11 |
| T-10 | Flag off means no behavioural change (per `AGENTS.md` §6) | Every phase |
| T-11 | Migration test: applies on top of stand-ins and (when D-01 is met) on the real baseline; rollback reverses it | Every migration |
| T-12 | Accessibility: no colour-only meaning; axe on every League screen | 06 to 10 |
| T-13 | Load: leaderboard read latency and refresh duration on the synthetic dataset | 12 |
| T-14 | The worked example of `ALGORITHM_GUIDE.md` section 12 is read back from the SQL and asserted (`lib/core/league-algorithm-guide-sql.test.ts`); a rule change that alters a sample record fails it | Every phase that changes ledger rules |
| T-15 | Slice P: isolated PostgreSQL checks for disabled flags, function grants, findings and recommendations, count ordering and limits, and reversible installation (`lib/core/league-curriculum-deficiency-sql.test.ts`). Real curriculum and cohort performance require Preview validation. | 04 |
| T-16 | Assignment-aware remediation, new evidence and current counts, flags and grants, immutable history, cascade and rollback on isolated PostgreSQL | 04 |
| T-17 | Phase 10 slice A: trophy cabinet flags and grants, who can read, active versus archived versus revoked, history unchanged after transfer and promotion, no revocation reason, rollback, on isolated PostgreSQL (`lib/core/league-trophy-cabinet-sql.test.ts`). Stand-in badge tables; no browser check. | 10 |
| T-18 | Phase 10 slice B: trophy cabinet screen, shelves by state, plain-words text, empty and not-allowed states, both pages render before data loads (`components/league/TrophyCabinet.test.tsx`). Static rendering only: no DOM test environment exists, so the flag-off, loading and error paths inside the effects were not run in a test, and nothing was looked at in a browser. | 10 |
| T-19 | Phase 10 slice C: academic passport flags and grants, who can read, level history newest first after transfer and promotion, highest finalized badge per scope ignoring revoked and superseded, exact key set, history kept after membership removal, rollback, on isolated PostgreSQL (`lib/core/league-academic-passport-sql.test.ts`). Stand-in accounts, schools and badge tables; no browser check. | 10 |
| T-20 | Phase 10 slice D: academic passport screen, levels newest first with current and past marked, best badge per scope, plain-words text and fixed month names, empty and not-allowed states, both pages render before data loads (`components/league/AcademicPassport.test.tsx`). Static rendering only: no DOM test environment exists, so the effect paths are not exercised and nothing was opened in a browser. |
| T-21 | Phase 10 slice E: subject mastery history flags and grants, who can read, closed periods only, latest revision wins, provisional latest result hides the period, other indices ignored, subject order, exact key set with no policy, fingerprint, reason, topic or time data, no writes, rollback keeps stored results (`lib/core/league-passport-mastery-sql.test.ts`). Stand-in `index_results` table. |
| T-22 | Phase 10 slice E screen: the subject history section, status and percentage text, no mastery figure without enough evidence, empty and not-allowed states (`components/league/AcademicPassport.test.tsx`). Static rendering only. |
| T-23 | Phase 10 slice F: passport activity flags and grants, who can read, terms newest first with the no-period group last, per-stream counts with competition grouped, unanswered kept apart, flagged and excluded rows left out silently while a cleared row counts, exact key set with no source, reference, question or time data, no writes, rollback keeps the ledger (`lib/core/league-passport-activity-sql.test.ts`). Stand-in ledger tables. |
| T-24 | Phase 10 slice F screen: the activity section, plain-words streams and counts, skipped note only when needed, empty and not-allowed states, no rank wording (`components/league/AcademicPassport.test.tsx`). Static rendering only. |
| T-25 | Phase 10 slice G: passport growth flags and grants, who can read, closed terms only, latest revision wins, falls kept as negative, both figures returned as stored, other indices ignored, exact key set with no policy, fingerprint, reason or subject data, no writes, rollback keeps stored results (`lib/core/league-passport-growth-sql.test.ts`). Stand-in `index_results` table. |
| T-26 | Phase 10 slice G screen: the growth section, plain-words change with sign, both figures, direction marks, empty and not-allowed states (`components/league/AcademicPassport.test.tsx`). Static rendering only. |
| T-27 | Phase 10 slice H: milestone flags and grants, who can read, badge states and lock reasons, band steps from confirmed ranks, revoked, superseded and other-level awards ignored, official finished terms only, remediation topics only while on, exact key set with no cohort of others or other learner, no writes, rollback and re-install (`lib/core/league-milestones-sql.test.ts`). Real hierarchy and badge registry; stand-in results, curriculum and remediation tables. |
| T-28 | Phase 10 slice H screen: off by default asks nothing and renders nothing, failure keeps the cabinet, next milestone marked, five at most, badge states and lock reasons (`components/league/TrophyCabinet.test.tsx`). Static rendering only. |
| T-29 | Public leaderboard page: closed result carries no data, closed and loading states draw no filters or rows, filters only from fixed lists, only reader fields rendered, ties and Elite 10, own-rank states, no raw database message, not indexed (`components/league/PublicLeaderboard.test.tsx`). Static rendering and plain functions only: effects, back button and browser not exercised. | 08 |
| T-30 | Phase 11 integrity and disputes: off means every function refuses and existing decisions, badge issue and publication behave as before; grants and private tables; queue; holds against the real badge issue and publication functions; who may ask for a review; no reason or other learner in learner reads; append-only; erasure; rollback and re-apply (`lib/core/league-integrity-sql.test.ts`). Real League migrations over stand-in application tables; badge issue needs a relaxed PostgreSQL setting because of a defect in `20261208020000`. |
| T-31 | Phase 10 slice I: badge guide off by default (no link on either cabinet, no guide), loading state before the switch is known, content and colour names matching the artwork (`components/league/BadgeGuide.test.tsx`). Static rendering only. |
| T-32 | Publication reads and lifecycle: refused until all four switches are on, administrators only, preview shows exactly the public fields and no learner id, minor without consent not listed, publish refused before approval, self-approval accepted, new board retires the old, rollback keeps snapshots (`lib/core/league-publication-admin-sql.test.ts`, stand-in accounts, consent, policy and result tables). Screen: static rendering only (`components/league/PublicationCards.test.tsx`). | 08 |
| T-33 | Phase 11 screens: ask-for-a-review form and status list, not-allowed and empty states, no internal wording; administrator queue, request detail and trail; pages render before data loads; menu and links only behind the switch (`components/league/Integrity.test.tsx`). Static rendering only. |
| T-34 | Badge issuing run for real: the failure before the fix, same grants and security after it, every scope and rank band, issue once with event and audit, revoke, refusals (rank, cohort, non-administrator, switch off), rollback and re-apply (`lib/core/league-badge-issue-sql.test.ts`, `lib/core/league-chain-fixture.ts`). |
| T-35 | Badge issuing from stored results: off by default, administrators only, finished terms, latest official results, ties, small and withdrawn groups, changed-list refusal, once only, held learners, national scope, rollback (`lib/core/league-badge-run-sql.test.ts`) and the screen cards (`components/league/BadgeIssueCards.test.tsx`). |
| T-36 | Publication safeguards: shortened names, re-check after withdrawal, erasure and minor without consent, take-down with reason and audit, off with the switch off, rollback (`lib/core/league-publication-safeguards-sql.test.ts`); take-down and revoke controls (`components/league/PublicationSafeguards.test.tsx`). |
| T-37 | Learner tour: off by default, six steps with back and next, links only to existing pages (`components/league/Onboarding.test.tsx`). |
| T-38 | Badge notices: off by default, once per award, needs the cabinet switch, none on revoke, a failed notice does not stop the award, rollback (`lib/core/league-badge-notices-sql.test.ts`). |
| T-39 | Badge sharing and checking: off by default, nothing found until shared, no identifying field, guardian needed for a minor, strangers refused, revoked, withdrawn and erased, rollback (`lib/core/league-badge-verification-sql.test.ts`) and screens (`components/league/BadgeVerification.test.tsx`). |
| T-40 | Results console: off by default, administrators only, batches cover every learner and repeat stores nothing, withdrawal only for the impact shown, new revisions need a reason, ledger unchanged, rollback (`lib/core/league-results-console-sql.test.ts`) and screen (`components/league/ResultsConsole.test.tsx`). |
| T-41 | Account menu: off by default with the side menu untouched, only League links move, new links added, closed by default, League section folds, no section without links (`components/AccountMenu.test.tsx`); grouped side menu keeps every link, opens only the current heading and is used only while on (`lib/nav/clean-menu.test.tsx`). Static rendering; both were also viewed in a browser with sample data. |
| T-42 | Re-marking, subject badges, Hall of Fame, special achievements, certificates and notices: off by default, no browser access, corrections added without editing the ledger, ranking and names, draft rules give nothing, limits on notices, rollback (`lib/core/league-complete-sql.test.ts`). |
| T-43 | League design and new screens: switches off leave pages unchanged, badge drawing, cabinet, insights bands, public badge check without a name, certificate and QR address, administrator buttons (`components/league/LeagueDesign.test.tsx`). Static rendering. |
