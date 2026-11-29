# QuizBox Scheduled Assignments, Parent Learning Intelligence & Teacher Engagement — Implementation Register

**Date:** 2026-11-29  
**Branch:** `feature/topics-not-strands-and-generator-focus`  
**App Root:** `Codes/QuizBox_Batch1_Student_Teacher_Assessment`  
**Status:** Active Implementation (Preview / Local PostgreSQL via PGlite)

---

## 1. Baseline Audit Summary

| Area | Current State in Repo | Reuse / Extend / New |
|---|---|---|
| Framework & Stack | Next.js 15 (`15.2.4`), React 19, TypeScript 5.8, Supabase JS (`2.49.1`), Recharts (`3.10.1`), Lucide icons, Vitest + `@electric-sql/pglite` | Reuse |
| Baseline Tests & Lint | `npm run lint`: 0 errors. `npm test`: 180 test files passed (1513 tests), 6 live test files skipped (no live Supabase env). `npm run typecheck`: 0 errors in `app/`, `components/`, `lib/`; 7 pre-existing errors in `QuizBox_Complete_Claude_Design_Export_2026/` and `scripts/standardize-question-files-20261028.ts`. | Baseline recorded |
| Roles & Auth (`lib/core/roles.ts`, `lib/auth.ts`, `AppShell.tsx`) | `parent_guardian` exists in `PLATFORM_ROLES` and `quizbox_core.held_roles` (via `account_relationships`), but `getHomeRouteForRole` / `AppShell` / `onboarding` do not yet route or expose `/parent` workspace. | Extend |
| Guardian-Learner Links (`account_relationships`) | `public.account_relationships` (`guardian`, `sponsor`, `institutional`) with `can_fund`, `can_view_progress`, `can_manage_account`, `consent_status`, `quizbox_core.relationship_allows(...)`, `qb_relationship_request`, `qb_relationship_decide`. | Reuse + Extend (safe guardian-child linking/listing helper) |
| Question Bank & Curriculum (`curricula`, `curriculum_nodes`, `questions`) | Active curricula per market (`market_curricula`), hierarchy (`subject` → `strand` → `sub_strand` → `content_standard` → `learning_indicator`), `questions` with `status = 'active'`, `validation_status in ('approved','validated')`, `qb_question_is_available(q)`. | Reuse |
| Assessment Engine (`assessments`, `assessment_questions`, `attempts`, `responses`, `gradebook`) | Immutable question snapshots (`assessment_questions`), server-side scoring (`qb_start_attempt`, `qb_save_response`, `qb_save_practice_response`, `qb_submit_attempt`, `qb_complete_attempt`), `learning_events`, `mastery_records`, `xp_transactions`. | Reuse + Extend |
| Teacher Assignments (`assignments`, `assignment_targets`) | `assignments` requires `class_id` & `teacher_id` (`NOT NULL`). `qb_publish_assignment` snapshots questions and creates `assignment_targets`. | Extend (add `scheduled_assignment_series`, `scheduled_assignments`, `scheduled_assignment_allocations`, and link `assessments` + `attempts`) |
| Telemetry & Active Time | `responses.response_seconds` and `learning_events.response_seconds` exist, but no active-interval heartbeat / deduplicated session table exists. | New (`learning_sessions`, `learning_activity_intervals`) |
| Rewards | `wallets` (coins) and `qpoint_ledger` exist, but no parent/school performance reward rules or auditable reward ledger exist. | New (`reward_rules`, `reward_ledger`, `reward_ledger_events`) |
| Entitlements (`entitlements`, `platform_settings`) | `qb_my_access`, `qb_feature_allowed`, `platform_settings` feature flags exist. | Reuse + Extend (feature flags for `flags.scheduled_assignments`, `flags.teacher_cash_rewards`) |
| Notifications (`notifications`, `notification_deliveries`) | In-app `notifications` + `qb_notifications` RPC + web push (`push_subscriptions`). | Reuse + Extend (in-app notifications on publish, reward earned, reminder digest) |

---

## 2. Schema & API Mapping

### New Database Objects (Additive Migration: `20261129100000_scheduled_assignments_and_rewards.sql`)
1. `public.scheduled_assignment_series`: owner, role, tenant, timezone, recurrence (`once`, `weekdays`, `custom_days`), start_date, end_date, status (`active`, `paused`, `cancelled`), idempotency_key.
2. `public.scheduled_assignments`: series_id, owner_user_id, owner_role (`parent_guardian`, `teacher`), origin (`home`, `school`), assessment_id, curriculum_id, subject_node_id, subject_code, subject_name, grade_code, local_date, timezone, available_at, due_at, question_count, selection_mode (`general`, `targeted`, `class_common`), difficulty, topic_node_ids, target_score_pct, late_policy (`allow_late`, `no_late_reward`, `block_late`), status (`draft`, `scheduled`, `published`, `paused`, `cancelled`), frozen_at, idempotency_key.
3. `public.scheduled_assignment_allocations`: scheduled_assignment_id, student_id, student_user_id, class_id (nullable), status (`scheduled`, `available`, `in_progress`, `completed`, `cancelled`), available_at, due_at, first_attempt_id, best_attempt_id, completed_at, completed_late, first_score_pct, target_met. Unique `(scheduled_assignment_id, student_id)`.
4. `public.learning_goals`: owner_user_id, student_user_id, goal_type (`daily_minutes`, `weekly_minutes`, `daily_assignments`, `weekly_assignments`), target_value, active_days, timezone, effective_from, effective_to, status.
5. `public.learning_sessions` & `public.learning_activity_intervals`: server-bounded active learning time tracking with heartbeat deduplication (`dedup_key`), inactivity cap (120s), and overlap clipping.
6. `public.reward_rules`: issuer_user_id, issuer_role, scheduled_assignment_id, reward_type (`cash`, `noncash`, `points`), currency_code (`GHS`), amount_minor (bigint >= 0), noncash_label, min_score_pct, eligibility_policy (`first_on_time`, `first_any`, `best_before_due`), status (`promised`, `voided`).
7. `public.reward_ledger` & `public.reward_ledger_events`: issuer_user_id, student_user_id, reward_rule_id, scheduled_assignment_id, allocation_id, qualifying_attempt_id, reward_type, currency_code, amount_minor, noncash_label, status (`earned`, `approved`, `fulfilled`, `voided`), immutable audit trail. Unique `(reward_rule_id, allocation_id)`.
8. `public.assignment_templates`: reusable packages (system & user-owned).
9. Extend `public.attempts` with nullable `scheduled_assignment_id` and `allocation_id`, and extend `qb_start_attempt` / `qb_complete_attempt` / `qb_can_access_learning_assessment` to support scheduled assignments and trigger idempotent reward qualification.

### API & RPC Layer
- `lib/scheduled-assignments/metrics.ts`: Single authoritative metric-definition & calculation layer (used by parent dashboard, teacher dashboard, and CSV/JSON exports).
- `lib/api/scheduled-assignments.ts`: Typed client wrappers for parent/teacher scheduling, learner daily plan, reward approval/fulfilment, active-time heartbeats, learning goals, and analytics.
- `app/api/parent/...` & `app/api/teacher/...` & `app/api/student/...` (or direct authenticated Supabase RPCs following QuizBox's existing pattern).

### UI Routes
- `/parent` (`app/(app)/parent/page.tsx`): Parent Dashboard with native Learning Intelligence (At a glance, Today's learning, Subject report, Learning habits, Academic growth, Rewards, What to do next, Weekly summary export).
- `/parent/schedule` (`app/(app)/parent/schedule/page.tsx`): Compact Scheduled Assignments builder, draft queue, calendar/series management, and templates.
- `/student/plan` (`app/(app)/student/plan/page.tsx`) + `/student` (`Today's Learning` card): Learner daily plan queue (Today, Upcoming, History).
- `/teacher` + `/teacher/assignments` + `/teacher/schedule`: Enhanced class/group/individual scheduling, class summary, intervention list, and topic breakdown.

---

## 3. Architectural Decisions & Trade-offs
1. **Separate `scheduled_assignments` linked to `assessments` instead of altering `assignments.class_id NOT NULL`**: Preserves 100% backwards compatibility with existing teacher class assignments and `qb_publish_assignment` while reusing `assessments`, `assessment_questions`, `attempts`, `responses`, `learning_events`, and `mastery_records`.
2. **Database-enforced RLS + `SECURITY DEFINER` RPCs**: Follows QuizBox's existing `20261007100000_core_platform_foundation.sql` pattern so every read/write is verified server-side against `account_relationships` (`guardian` + `can_view_progress` / `can_manage_account`) or `classes` / `teacher_profiles`, and tested in real PostgreSQL via PGlite.
3. **Ghana Market Defaults (`Africa/Accra`, `GHS`)**: Configurable per market/account timezone, never hard-coded as unchangeable constants.
4. **No live payment / no real external notifications**: Cash rewards are recorded promises (`Reward promised by parent`, `Marked as given`). In-app notifications only in preview.

---

## 4. Acceptance & Verification Tracker
- [ ] Slice 1: Discovery & baseline (Done)
- [ ] Slice 2: Core scheduling migration + PGlite SQL tests
- [ ] Slice 3: Parent scheduler & Learner My Learning Plan UI
- [ ] Slice 4: Reward engine & ledger + race/idempotency tests
- [ ] Slice 5: Parent Learning Intelligence & active-time telemetry
- [ ] Slice 6: Teacher class scheduling & class analytics
- [ ] Slice 7: Templates, recurrence, notifications, mobile/a11y/security QA, screenshots & final report
