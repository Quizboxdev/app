# Existing system audit: QuizBox Academic League, Phase 00

| | |
|---|---|
| Phase | 00, Discovery, audit and baseline |
| Audited revision | `origin/main` at `890697a5` (PR #146), 2026-11-30 |
| Audit date | 2026-12-03 |
| Method | Static audit of the repository and its 194 migrations, plus the baseline checks in `TEST_REGISTER.md` |
| Not done | No live database access, no Production or Preview data, no browser walk-through of running screens (see "Limits" below) |

This is the evidence base for every later phase. Claims here are tagged **[verified]** (read in code or migrations, or executed) or **[inferred]** (a reasonable reading that was not executed).

## 1. Limits of this audit

1. **Schema is "as declared in migrations", not "as running".** The schema map was built by statically parsing the 194 files in `supabase/migrations/`. Production could differ if a migration was skipped, edited after applying or applied out of order. The repository's own control for that is the fingerprint comparison in `docs/release/`, which only the owner runs. **Not done here.**
2. **No data-quality measurement.** Phase 00 asks for a data availability and quality assessment. That needs read-only queries against a real database. `AGENTS.md` §7 forbids agents touching Production, so this audit lists what the schema can and cannot provide and supplies a read-only SQL pack for the owner (`DATA_AVAILABILITY_ASSESSMENT.md`). Results are **pending**.
3. **No screen-level verification.** Pages were inventoried from the file tree; none was opened in a browser during this phase.
4. **The prototype was reviewed statically** (its text, structure and data fields), not exercised. See `PROTOTYPE_REVIEW.md`.
5. The scanner is regex-based. It cannot follow `execute format(...)` loops, so it cannot prove which tables have row-level security. Where that mattered, the SQL was read by hand (section 4.3).

## 2. Stack, conventions and rules that bind this programme

**[verified]** Next.js 15 (React 19), Supabase (Postgres, Auth, Storage), Vercel, Paystack for payments, Resend for email, web-push for notifications. Charts use Recharts; maths rendering uses KaTeX. TypeScript throughout. No ORM: the browser calls PostgREST with the user's JWT and writes go through `SECURITY DEFINER` RPC functions.

`AGENTS.md` is binding on all contributors, human or AI. The points that shape this programme:

| Rule (`AGENTS.md`) | Consequence for the Academic League |
|---|---|
| §2 `main` is protected; branches `claude/<topic>`; one topic per PR; owner merges with squash | The programme ships as a **series of small PRs**, not one large branch. |
| §3 Checks before a PR: `npm ci`, `tsc`, `eslint`, `vitest`, `npm run build` | Every phase must keep these green. |
| §4 Stage explicit paths only; no zips, exports, generated reports, content data | Prototype zips, the `.docx` and any synthetic datasets stay **outside** the repo. |
| §5 Migrations: new timestamped file + rollback in `supabase/rollback/` + an isolated-Postgres test; additive and idempotent; regenerate the release kit; **never apply** to Preview or Production | Satisfies plan §2 ("rollback or forward-recovery"). Applying is always the owner's step. |
| §6 New behaviour ships **off** behind `platform_settings` key `flags.<name>`, with a test that behaviour is unchanged when off | Maps directly onto plan Phase 14 (staged activation). Every league surface needs its own flag. |
| §7 Agents do not touch Vercel, Supabase projects or Production data | No agent-run load test or data profiling against real environments. |
| §9 Honesty: say what was and was not verified | Matches plan §22 and §25. |

Migration hygiene is enforced by tests (`lib/core/migration-hygiene.test.ts`): every `security definer` function must pin `search_path`, every new function must state its grants in the same migration, and only an allow-list of functions may be granted to `anon`.

## 3. Application surface

**[verified]** 164 `page.tsx` files, 53 API route handlers, about 220 files in `components/`, and `lib/` split into 50+ areas.

- Route groups: `(public)` marketing and public challenge/inter-school pages; `(app)` the signed-in shell (`AppShell`); `auth`, `login`, `onboarding`; `api`.
- Roles with a home area under `(app)`: `student`, `teacher`, `school`, `parent`, `family`, `sponsor`, `admin`, `review` (SME), `creator`, `seller`, `affiliate`, plus `practise`, `play`, `competition`, `interschool`, `mock-exams`.
- Server-side route gating exists in `middleware.ts` but is **off unless `QB_SERVER_GUARD` is "on"**; otherwise gating is client-side. (An earlier audit item, QB-AUD-006, tracked this.)
- Pages most relevant to the League: `student/` (home, plan, results, attempt), `teacher/` (schedule, gradebook, submissions), `school/` (performance, classes, learners, teachers), `parent/` (dashboard, schedule), `interschool/`, `competition/`, `play/`, `admin/`.

## 4. Database

### 4.1 Size and shape **[verified, static]**

| | Count |
|---|---:|
| Migrations | 194 (`20260926180457` to `20261130100000`) |
| Rollback scripts | 135 |
| Tables created by migrations | 215 across **8 schemas** (a floor: at least 11 more are used but created elsewhere, see 4.4) |
| Functions | 951 across 15 schemas, 924 of them `security definer` |
| Views | 7 (6 SME, 1 `qpoint_balances`); no materialised views |
| Feature flags found | 25 (`flags.*` in `platform_settings`) |
| Enums | 9 |

Tables by schema: `public` 162, `quizbox_interschool` 18, `quizbox_competition` 16, `quizbox_factory` 8, `quizbox_private` 5, `quizbox_sources` 4, `quizbox_sme` 1, `quizbox_stats` 1. Only `public` is exposed through the Data API; the others are reached only through `SECURITY DEFINER` functions (section 4.3).

**A plan assumption to correct:** the plan's table list implies a single schema. Here, competition, inter-school, factory and stats data are in their own schemas. New League tables must pick a placement deliberately (`DECISION_REGISTER.md`, OD-05).

### 4.2 Migration numbering **[verified]**

Most versions are real timestamps, but some are not calendar dates (for example `20261055100000`, `20261074100000`, `20261082100000`). They sort correctly and apply in order, but they are a trap for tooling that parses them as dates and are linked to a currently failing release-kit test (`TEST_REGISTER.md`).

### 4.3 Row-level security and privileges **[verified by reading the SQL]**

- Tables in the internal `quizbox_*` schemas: `20261018140000_rls_internal_schemas.sql` switches RLS on for every table in those schemas that has it off, and the schemas are revoked from `anon` and `authenticated`.
- Tables in `public` created by the foundation, market and enforcement migrations are RLS-enabled in `do $$ ... foreach ... execute format(...)` loops with `revoke all ... from anon, authenticated` and `grant select ... to authenticated`.
- A naive scan of the files reports about 34 `public` tables and 25 internal tables "without RLS". **That figure is a scanner artefact** (it cannot read the loops) and must not be quoted. No RLS gap was found by reading the loops, but **live confirmation is outstanding** (owner fingerprint, `DEPENDENCY_REGISTER.md` D-02).

### 4.4 Objects used by migrations but not created by them **[verified]**

Static parsing found tables that migrations insert into, alter, reference by foreign key or secure with RLS, but for which **no `create table` appears in any of the 194 files**: `question_versions`, `question_banks`, `question_bank_items`, `tenants`, `sponsor_profiles`, `source_documents`, `media_assets`, `assessment_results`, `competition_teams`, `competition_team_members` and `public.competitions` (the only `competitions` created by a migration is `quizbox_interschool.competitions`). The first migration (`20260926180457_initial_quizbox_jhs_schema.sql`) creates only 18 tables.

So these objects exist in Production through something outside the migration chain (a baseline or dashboard-created objects). Consequences for the League:

1. **Do not assume a migration can be tested against "the schema".** The repository's isolated-Postgres tests use hand-written stand-ins for such tables, so a League migration that depends on one (for example `question_versions` for ledger version references) is only proven against the stand-in.
2. **Phase 01 must obtain the real definitions** (owner: a read-only schema export, `DATA_AVAILABILITY_ASSESSMENT.md` query Q-00) before any migration references these tables.
3. Whether other, un-flagged objects are also baseline-only cannot be judged statically.

(The untracked local folder `supabase/prod_dump/` seen in the owner's working copy suggests a dump exists. It was **not** read, because `AGENTS.md` keeps such material out of the repository and it may hold Production data.)

## 5. Roles and identity

**[verified]** `lib/core/roles.ts` defines 15 platform roles: `student`, `parent_guardian`, `teacher`, `school_admin`, `school_owner`, `sme_reviewer`, `senior_reviewer`, `sponsor_user`, `sponsor_admin`, `content_manager`, `competition_manager`, `support_agent`, `finance_admin`, `platform_admin`, `super_admin`. Server RPCs (`qb_my_roles`, `quizbox_core.held_roles`) are authoritative; the TS helpers drive only UI.

- Single identity, multiple roles; active workspace remembered in `user_workspace_context`.
- Guardian-to-learner links: `account_relationships` (`can_view_progress`, `can_fund`, `can_manage_account`, `consent_status`, validity window) plus `parent_profiles` and family workspaces. This already models "authorised guardian" for plan §11.
- Learner consent and minors: `learner_consent`, `student_profiles.is_minor`, `managed_by`, `erased_at`; a weekly managed-erasure cron exists.
- Market scoping: `quizbox_market.*` (45 functions, e.g. `market_allowed`, `is_super`) plus restrictive RLS policies on market-bound tables.

## 6. Engines

### 6.1 Practice and assessment engine (the evidence source)

**[verified]**

- Tables: `attempts`, `responses` (`unique(attempt_id, question_id)`), `assessments`, `assignments`, `learning_events`, `mastery_records`, `xp_transactions`, `gradebook`.
- Entry RPCs: `qb_start_attempt`, `qb_start_quick_practice`, `qb_start_mixed_practice`, `qb_save_practice_response`, `qb_complete_attempt`, `qb_start_scheduled_attempt`.
- **Scoring is server-side.** Correctness and marks are written by SQL (`update public.responses set is_correct = ..., marks_awarded = ...`), so the browser is not trusted for scores. This already meets plan §19.
- **Idempotency is partial.** `responses` is unique per attempt and question; `learning_events` uses `on conflict (response_id) do nothing`; `xp_transactions` is unique on `(attempt_id, reason)`. Ingestion is not keyed by a client submission id.
- **`learning_events` is the nearest thing to the plan's ledger** (QBL-02). Columns: student, class, assignment, attempt, response, question, curriculum node, mode, `is_correct`, difficulty, `response_seconds`, `hint_used`, `attempt_number`, `occurred_at`.
- **Defect:** the writer inserts `hint_used = false` and `attempt_number = 1` as **literals** (`20261002170000_production_readiness_security.sql`, line 577). The "independence" component of the mastery formula is therefore effectively constant, and repeat attempts are indistinguishable. Historical rows cannot be corrected, only classified.
- **Ledger fields the plan requires and the table lacks:** question *version*, equivalent-question family, institution/enrolment at assessment time, academic year/term, curriculum version, scoring policy version, integrity review status, ranking eligibility status, marks awarded and maximum marks, completion status.

### 6.2 Existing mastery model **[verified]**

`mastery_records` holds one row per learner per curriculum node. Score formula (`lib/learning/mastery.ts`, mirrored in SQL):

`0.40 recent + 0.20 historical + 0.15 difficulty_adjusted + 0.15 consistency + 0.10 independence`

where `difficulty_adjusted` credits a correct answer as 100 (hard), 85 (medium) or 70 (easy). Confidence: high at 10 or more attempts, medium at 4, otherwise low.

This is a **practice-driven** measure. It conflicts with the plan in three ways: (a) fixed weights and difficulty multipliers are undocumented and unvalidated, which plan §2 and §8.4 forbid for ranking; (b) its inputs mix practice and assessment evidence; (c) its thresholds differ from the plan's bands (see 6.3). It can remain as an in-app practice indicator but **must not be relabelled QMI**.

### 6.3 Three classification vocabularies already in code **[verified]**

| Where | Labels and cut-offs |
|---|---|
| `calculateMastery` / SQL | Not Started, Learning, Developing (40), Proficient (68), Mastered (85 and at least 4 attempts), Needs Review (drop of 15 or more) |
| `masteryLevel` (`MasteryBadge`) | Needs Work (<40), Developing (40), Proficient (68), Mastered (85), with evidence caps (3 and 10) |
| `classifyProficiency` | Official CCP bands (kept separate in code comments) |
| Plan §9.3 | Deep green 80, Teal 68, Amber 54, Orange 40, Red below 40, Grey insufficient evidence |

Cut-offs 68 and 40 agree; **85 versus 80, and the 54 split of the 40 to 68 band, do not.** The plan itself says its bands must be verified against authoritative curriculum guidance before any official terminology is used. This is an owner decision (OD-01).

### 6.4 Competition engines: four, parallel, none feeding the ledger **[verified]**

| Engine | Storage | Ranking | Evidence shape | Certificates / awards |
|---|---|---|---|---|
| Challenges (public, campaign-based) | `public.challenge_*` | `qb_challenge_ranking`: `row_number()` with tie-breakers (stages, score, time, user id), **no shared ranks** | `challenge_attempts`, `challenge_responses (attempt, question, chosen_index, is_correct)` | `challenge_awards` (prize-linked) |
| Sponsor competitions | `quizbox_competition.*` | `leaderboard (competition, participant, result, rank)`, `official_results` | `participations`, snapshots with checksums | none found |
| Inter-school | `quizbox_interschool.*` | `school_results.rank` and `round_results.rank` via `rank()` (shared ranks) | `sittings.answers` (jsonb), `round_results` | `certificates` with public code, issue, **verify and revoke** functions; disputes and score adjustments |
| Mock exams | `public.mock_exam*` (9 tables incl. enrolments), functions in schema `quizbox_mock` | `quizbox_mock.grade_rank` (function) | enrolments; how attempts are stored (own table or shared `attempts`) **not verified** | none found |

**None of these write `learning_events` or `mastery_records`** (checked across all migrations). Plan QBL-02 therefore means integrating at least four separate evidence stores, not extending one.

Reusable patterns already in the codebase: frozen paper snapshots with checksums, dispute and adjustment records, certificate issue/verify/revoke with a public code, first-name-plus-initial identity on public boards (`challenge_leaderboard`), audience-gated visibility.

### 6.5 Scheduled assignments (merged 2026-11-30, PR #143) **[verified]**

Adds `scheduled_assignments`, allocations, `learning_goals`, `learning_sessions`, `learning_activity_intervals` (deduplicated active-time intervals), `reward_rules`, `reward_ledger`. These are directly useful for the Practice Index (engagement without raw volume) and for the remediation loop (an intervention can be a scheduled assignment).

## 7. Curriculum **[verified]**

- Tables: `curricula` (market-linked, versioned, effective dates), `curriculum_nodes` (self-referencing tree), `subject_catalog`, `curriculum_topics`, `topic_concepts`, `market_curricula`, `harmonized_concept_mappings`.
- Node types in use: `education_level`, `grade`, `subject`, `strand`, `sub_strand`, `topic`, `subtopic`, `content_standard`, `learning_indicator`, `learning_objective`. **The full plan hierarchy (Subject, Strand, Sub-strand, Content Standard, Learning Indicator) is representable.**
- `questions` (60 columns) carries `curriculum_node_id`, `content_standard_code`, `indicator_code`, `difficulty_code`, `cognitive_level`, `marks`, `version`, `text_hash`, `answer_hash`, `duplicate_group_id`, `validation_status`.
- **Question versioning exists, but its table is not defined in the migrations.** A trigger (`qb_question_editorial_guard`, `20261002150000_question_factory_governance.sql`) bumps `questions.version` and writes a full JSON snapshot to `public.question_versions (question_id, version_no, snapshot, change_reason, created_by)` whenever answer-affecting fields change; `question_reviews` and sponsor-competition questions already reference `question_versions(id)`. **No `create table` for `question_versions` exists anywhere in `supabase/migrations/`** (see 4.4). Responses and `learning_events` do **not** record which version was answered (only assignments do, through `assignment_question_versions`).
- **Remaining gaps against plan §7 and §9:** `duplicate_group_id` is a candidate for "question family" but its semantics were not verified; no explicit attribution policy for multi-mapped questions; version snapshots are whole-row JSON, with no flag for "material change" versus "cosmetic edit".
- Academic levels in the database are `B7`, `B8`, `B9` (JHS 1 to 3) and `SHS1`, `SHS2`, `SHS3`. The plan and prototype say "Basic 7". Display naming is an owner decision (OD-02).

## 8. Market, region, school, class and learner hierarchy

| Plan level | What exists **[verified]** | Gap |
|---|---|---|
| Market / country | `countries`, `markets` (currency, timezone, locale, `is_test`), `market_curricula`, `user_market_memberships` | none structural |
| Region / district | `region` and `district` are **free-text columns** on `institutions` and `school_directory` (the directory adds normalised `district_key`) | No region or district entities, so regional rankings and region isolation have no clean key |
| School | `institutions` (verified_at / verified_by), `school_directory` (curated list, `institution_id` link), `institution_memberships` | OK as the school anchor |
| Academic level | `academic_levels` (code, stage, sequence) | OK |
| Class / section | `classes` (`grade_code`, `academic_year`, `term`, `institution_id`, `curriculum_id`) | Level versus section is representable; no distinct "section" attribute |
| Enrolment | `student_profiles.institution_id` (current only), `class_memberships` (`joined_at`, `status`), `institution_memberships` (`joined_at`, `status`) | **No end dates and no validity windows**, so "school at assessment time" and transfers cannot be reconstructed (plan §5) |
| Progression | `student_level_history` (from/to level, academic year, promotion status) | Covers level changes, not school changes |
| Academic period / season | `classes.academic_year`, `classes.term` as text | No periods table; competition "season" exists only per engine |

## 9. Existing leaderboards and gamification

- Ranking is per engine (6.4). There is **no platform-wide, mastery-based ranking** and no per-market or per-region board.
- `xp_transactions` (points per answer, completion, high score), `user_streaks`, `badge_definitions` (code, name, criteria jsonb, active) and `user_badges` (user, code, awarded_at, source jsonb) exist but are minimal: no lifecycle states, no registry identifier, no verification.
- UI: `components/achievements/AchievementBadge.tsx` (gold/silver/bronze/standard chip with a lucide icon) and `LeaderboardPodium.tsx`. These are **generic tier medals**, the kind plan §15 says must not be the primary identity.
- Public identity convention today: first name plus last initial. The plan asks for "alias or authorised identity". Reconcile in OD-08.

## 10. Brand and design system

- Tokens are CSS custom properties in `app/globals.css` (design-system refactor, 2026-10). A comment cites `design-system/tokens.json`, but **that file is not in the repository**.
- Fonts: Sora (display) and DM Sans (body), self-hosted. The prototype uses **Lato from Google Fonts** and states its logo, colours and typography are placeholders (OD-03).
- Approved assets present: `public/brand/quizbox_logo_crop.png`, `quizbox-mark.webp`, app icons, `public/logo.jpg`, subject logos. **No Q-Badge assets, no badge asset manifest, no dark-mode treatment** exist.
- Existing visual components worth reusing: `MasteryBar`, `MasteryRing`, `DistributionBars`, `TrendChart`, `CurriculumBrowser`, `CurriculumCascade`, `StatCard`, and (from the scheduled-UX PR) heatmap and calendar primitives.

## 11. Aggregation and scheduling

- `quizbox_stats.snapshots` (section, payload, `computed_at`): a persisted aggregate with refresh functions; kept warm by `pg_cron` **where that extension is installed** (the migration skips it otherwise).
- `POST /api/ops/refresh-analytics` (secret-guarded) calls `qb_refresh_daily_metrics` and `qb_refresh_learning_metrics`.
- Vercel crons: weekly managed erasure, daily inter-school.
- No materialised views and no incremental aggregation framework. Plan §20.2 (snapshots, incremental refresh, published refresh timestamps) is new work built on these patterns.

## 12. Testing and CI

- 336 test files; 92 are `*-sql.test.ts` running real migrations on in-memory PostgreSQL (PGlite). Vitest config extends timeouts for those fixtures.
- CI job `check`: `tsc`, `eslint`, `vitest`, `npm run build`, `npm audit --omit=dev --audit-level=high`. Monthly checklist workflow for fingerprints and dependency review.
- **Absent:** end-to-end browser tests, accessibility tests, visual regression, load testing, and any psychometric tooling. Plan §22 requires several of these; each is new tooling to propose (`DEPENDENCY_REGISTER.md`).
- Caveat: DB tests use hand-written stand-in schemas for accounts and curriculum, so integration with the real definitions is only partly proven (the fixtures say so themselves).

## 13. Deployment

Vercel (two crons in `vercel.json`) and Supabase (Preview and Production, owned by the owner). Production is deployed only by the owner merging a PR; migrations are applied by hand through the release-kit "paste parts" (`docs/release/`). Existing audit docs in `docs/architecture/` are dated 2026-10-21 and are **partly stale** (they say "no CI" and "106 migrations"); this audit supersedes them for the League's purposes.

## 14. Summary of findings

| ID | Finding | Severity for the programme |
|---|---|---|
| F-01 | Four competition engines store evidence separately; none feed `learning_events` | High |
| F-02 | `learning_events` writes `hint_used = false` and `attempt_number = 1` as literals | High |
| F-03 | Existing mastery formula uses undocumented fixed weights and difficulty multipliers; must stay separate from QMI | High |
| F-04 | Three classification vocabularies already exist; none matches the plan's six bands | Medium |
| F-05 | No enrolment end dates; school at assessment time cannot be reconstructed | High |
| F-06 | Region and district are free text; no entities to rank or isolate by | High |
| F-07 | Question versions are snapshotted, but responses and `learning_events` do not record the version answered; question-family semantics unconfirmed | Medium |
| F-16 | At least 11 tables used by migrations are never created by them (4.4): the migration chain alone does not rebuild the schema | High (affects every migration and the isolated-DB tests) |
| F-08 | No scoring-policy, eligibility, integrity or ranking-snapshot structures | High (new build) |
| F-09 | Badge tables are minimal; certificate issue/verify/revoke exists only for inter-school | Medium |
| F-10 | Existing challenge ranking has no shared ranks for ties; plan requires them | Medium |
| F-11 | No e2e, accessibility, visual-regression or load-test tooling | Medium |
| F-12 | Prototype uses placeholder brand, fonts and "Basic n" labels | Medium |
| F-13 | Two baseline tests fail locally on `main` (one is a Windows CRLF artifact); see `TEST_REGISTER.md` | Medium (affects the `check` gate) |
| F-14 | Non-calendar migration version prefixes | Low |
| F-15 | Existing architecture docs partly stale | Low |
