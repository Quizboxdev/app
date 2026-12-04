# Data availability and quality assessment

**Status: schema-level assessment done; first measurement of real data done on 2026-12-04 (section 5).**
Phase 00 asks for a data quality assessment. The agent has no access to Production, Preview or any copy of learner data (`AGENTS.md` §7), so the measurements in section 5 were produced by the owner running a read-only script and the agent reading the aggregate report. Section 1 states what the schema can and cannot supply. Section 2 is the read-only SQL pack. Section 3 says how to return results safely. Section 5 holds the results and section 6 what they mean for Phase 02.

## 1. What the schema can supply (static)

Evidence needed by the plan versus where it would come from today.

| Plan need | Source today | Available? | Known weakness |
|---|---|---|---|
| Question answered, correct or not, time taken | `responses`, `learning_events` | Yes, for practice and assignments | Competition sources store this elsewhere in other shapes (challenge `choice index`, inter-school `answers` as JSON) |
| Curriculum node per answer | `learning_events.curriculum_node_id`, `questions.curriculum_node_id` | Yes where the question is mapped | Share of unmapped or text-only questions is unknown (`questions` also keeps `strand_name`, `indicator_code` as text) |
| Hint use, attempt order | `learning_events.hint_used`, `attempt_number` | **No**: written as constants (false, 1) | Cannot be recovered for historic rows |
| Question version answered | Assignments only (`assignment_question_versions`) | **No** for practice, competitions, ledger | Responses carry no version |
| School at the time of assessment | `student_profiles.institution_id` (current), `class_memberships` (no end date) | **No** | Transfers and promotions rewrite the present, not the past |
| School identity | Three overlapping fields: `institution_id`, `school_directory_id`, free-text `school_name` on `student_profiles` and `classes` | Partly | Same school may appear under different names; duplicates unknown |
| Region and district | Free text on `institutions`, `school_directory`, `student_profiles` | Partly | Spelling variants; no entity to join |
| Level / grade | `student_profiles.grade_code` and `education_level`, `classes.grade_code`, `student_level_history` | Yes | `grade` text versus `grade_code`: consistency unknown |
| Academic year, term | `classes.academic_year`, `classes.term` (text) | Partly | No period table; evidence rows carry no period |
| Minor status and consent | `student_profiles.is_minor`, `learner_consent` | Yes | Coverage of consent records unknown |
| Guardian link | `account_relationships` | Yes | Verification level unknown |
| Integrity signals | None at ledger level | **No** | Inter-school has disputes only for its own sittings |

## 2. Read-only SQL pack (owner runs; aggregates only)

Run on a **Preview copy** or a read replica, as a role with read access, in a read-only transaction. Every query returns counts or percentages only. Do not return `user_id`, names, emails or any row-level data. **Suppress or round any group with fewer than 10 learners** before sharing.

```sql
begin read only;

-- Q-00  Schema export for tables the migrations do not create (see audit 4.4)
--       Run in psql:  \d+ public.question_versions   (and the other ten tables listed there)
--       Share the DDL only.

-- Q-01  Volume and time span of the evidence in learning_events
select count(*) as events,
       count(distinct student_user_id) as learners,
       min(occurred_at)::date as first_day,
       max(occurred_at)::date as last_day
from public.learning_events;

-- Q-02  Events by mode (practice, assignment, etc.)
select mode, count(*) from public.learning_events group by 1 order by 2 desc;

-- Q-03  Constants check: how much independence information actually exists
select hint_used, attempt_number, count(*) from public.learning_events group by 1,2 order by 3 desc;

-- Q-04  Share of events mapped to a curriculum node, and node depth coverage
select count(*) filter (where curriculum_node_id is null) as unmapped,
       count(*) as total
from public.learning_events;

select n.node_type, count(*) as events
from public.learning_events e
join public.curriculum_nodes n on n.id = e.curriculum_node_id
group by 1 order by 2 desc;

-- Q-05  Questions: mapped to a learning indicator, and duplicate groups
select count(*) as questions,
       count(*) filter (where curriculum_node_id is not null) as mapped_to_node,
       count(*) filter (where indicator_code is not null) as has_indicator_code,
       count(*) filter (where duplicate_group_id is not null) as in_duplicate_group
from public.questions
where status = 'active';

-- Q-06  Learners by identity completeness (counts only)
select count(*) as learners,
       count(*) filter (where institution_id is not null) as with_institution,
       count(*) filter (where school_directory_id is not null) as with_directory_link,
       count(*) filter (where school_name is not null and institution_id is null) as text_school_only,
       count(*) filter (where grade_code is null) as no_grade_code,
       count(*) filter (where is_minor) as minors,
       count(*) filter (where erased_at is not null) as erased
from public.student_profiles;

-- Q-07  Region and district spelling spread (distinct raw values vs normalised)
select count(distinct region) as raw_regions,
       count(distinct lower(trim(region))) as normalised_regions
from public.institutions;

select count(distinct district) as raw_districts,
       count(distinct lower(trim(district))) as normalised_districts
from public.institutions;

-- Q-08  Schools: institutions vs directory, and likely duplicates by normalised name
select (select count(*) from public.institutions) as institutions,
       (select count(*) from public.school_directory) as directory_rows,
       (select count(*) from public.school_directory where institution_id is not null) as linked;

select count(*) as duplicate_name_groups
from (select name_key from public.school_directory group by 1 having count(*) > 1) d;

-- Q-09  Enrolment history: rows lacking any end information, and level changes
select (select count(*) from public.class_memberships) as memberships,
       (select count(*) from public.student_level_history) as level_changes,
       (select count(distinct student_id) from public.student_level_history) as learners_with_history;

-- Q-10  Competition evidence by source (volume only)
select 'challenge_attempts' as source, count(*) from public.challenge_attempts
union all select 'interschool_sittings', count(*) from quizbox_interschool.sittings;
-- Add sponsor-competition participations and mock-exam attempts once their table names
-- are confirmed from Q-00.

-- Q-11  Per-level evidence depth (needed for minimum-sample rules)
select p.grade_code, count(distinct e.student_user_id) as learners,
       percentile_cont(0.5) within group (order by c.n) as median_events_per_learner
from public.learning_events e
join public.student_profiles p on p.user_id = e.student_user_id
join lateral (select count(*) n from public.learning_events x where x.student_user_id = e.student_user_id) c on true
group by 1 having count(distinct e.student_user_id) >= 10
order by 1;

-- Q-12  Scoring consistency: attempts whose stored percentage disagrees with their responses
select count(*) as attempts_checked,
       count(*) filter (where abs(a.percentage - 100.0 * r.got / nullif(r.total, 0)) > 0.5) as mismatched
from public.attempts a
join lateral (select sum(coalesce(marks_awarded, 0)) got, sum(1)::numeric total
              from public.responses where attempt_id = a.id) r on true
where a.status = 'submitted';   -- adjust to the actual status literal if it differs

rollback;
```

Notes for the owner:

- Q-12 assumes one mark per response; if marks differ, compare against `attempts.total_marks` instead. Treat Q-12 as a smoke test, not a verdict.
- If any query is slow, run it on a sampled copy rather than Production.
- The queries were written from the migrations and **were not executed** by the agent. If one fails on a column name, that is a finding about the live schema (feed it back; see `DEPENDENCY_REGISTER.md` D-02). They were later run by the owner; see section 5 for the changes made to the pack and for the results.

## 3. Returning results

Paste the aggregate output into a private document, not the repository. For any group with fewer than 10 learners, replace the number with "<10". The agent will use the results to complete this assessment and to set minimum-evidence rules in Phase 03.

## 4. Data-readiness verdict

**Not ready to design ranking evidence rules.** Three facts were known without any data and the measurements confirm them: independence cannot be reconstructed for historic events, school-at-the-time cannot be reconstructed for any event, and four evidence stores exist. The measurements add two more: the evidence volume is far too small to rank anyone yet (section 5), and no learner is linked to an institution in either database. The ledger (Phase 02) can be designed, because what it must add is now known (section 6), but ranking rules (Phase 03) cannot be set until decision OD-07 is made and real volume exists.

## 5. Measured results (2026-12-04)

### 5.1 How the measurement was made

- The owner ran a read-only script against **Preview** and **Production** from their own computer and the agent read the saved report. The script and the reports are kept outside the repository (they are working files, `AGENTS.md` §4).
- The script is the pack in section 2 with these changes: no wrapping transaction, so one failing query cannot hide the others; Q-11 rewritten to count events per learner once (the original counted per event); four added checks: P-00 (table names and estimated rows), P-01 (column names and types of the tables the pack reads), P-02 (events by month) and P-03 (attempt status values).
- Output is counts, percentages and column names only. No names, emails, identifiers or answers were read. In this document, counts for groups under 10 learners are shown as "<10" (section 3).
- **Read-only evidence.** Every statement is a `SELECT`. Production ran with the session confirmed read-only. The first Preview run, done through the connection pooler, reported `read_only: off` because the pooler ignores the startup option that sets it. Nothing was changed (the statements cannot write), but the guard did not hold on that run. The script now sets read-only itself and stops if it did not take.
- Estimated row counts in P-00 come from planner statistics and can lag the real counts (for example challenge attempts: estimate 26, counted 28 on Preview).

### 5.2 Results

| Area | Production | Preview |
|---|---|---|
| Learning events | 664 events from 14 learners, 1 Oct to 3 Dec 2026 (577 in November) | 177 events from <10 learners, 11 to 24 Nov 2026 |
| Events by mode | 630 assessment, 34 practice | 168 assessment, 9 practice |
| `hint_used`, `attempt_number` | false and 1 on all 664 events | false and 1 on all 177 events |
| Events mapped to a curriculum node | 100% (all at learning-indicator level) | 100% |
| Active questions | 99,595; all mapped to a node and an indicator code; 3,519 (3.5%) in a duplicate group | 60,877; all mapped; 9,959 (16%) in a duplicate group |
| Learners | 54 | 24 |
| Learners with an institution | 0 | 0 |
| Learners linked to a school directory row | <10 | 0 |
| Learners with free-text school name only | 23 | 13 |
| Learners with no grade code, minors, erased | <10, <10, 0 | <10, <10, 0 |
| Institutions; directory rows; directory rows linked to an institution | 0; 5,873; 0 | 0; 5,873; 0 |
| Directory name groups with duplicates | 26 | 26 |
| Regions or districts held on institutions | none (no institutions) | none |
| Class memberships; level-change records | 14; 0 | 16; 0 |
| Challenge attempts | 25 | 28 |
| Inter-school sittings | schema absent | 0 |
| Other competition, sponsor and mock-exam tables | all empty | all empty |
| Levels with at least 10 learners who have events (Q-11) | none | none |
| Events by month (P-02) | Oct 75, Nov 577, Dec 12 | Nov 177 |
| Attempt status values (P-03) | submitted 64, in progress 46 | submitted 23, in progress 4 |
| Scoring smoke check (Q-12) | 9 of 64 submitted attempts disagree (cause found: see 5.4) | 6 of 23 disagree (follow-up not run on Preview) |
| `question_versions` rows | about 102,000 | about 74,000 |
| `assignment_question_versions` rows | about 125 | about 132 |
| `assessment_results` rows | 64 counted (the planner estimate was about 48) | 0 (estimate) |

### 5.3 What the results do not prove

- **The scoring disagreement and `assessment_results` were open when this section was first written.** They were resolved for Production by a follow-up run on 2026-12-04 (section 5.4). Preview was not re-run.
- **Both databases are small and recent.** Preview is test data. Production holds under three months of events from 14 learners. Spelling spread of regions and districts (Q-07) could not be measured because no institution has a region or district.
- Estimated row counts are estimates (see 5.1). Exact counts are given where the pack counts them.
- Nothing was measured for consent coverage, guardian-link verification, or `grade` against `grade_code` consistency (section 1 rows). The pack did not cover them.

### 5.4 Follow-up on Production (2026-12-04)

Run by the owner with the same read-only method (section 5.1); counts and column names only.

- **The scoring disagreement is not a defect on Production.** Of 64 submitted attempts, the percentage agrees with its own score and total marks on all 64, the score equals the sum of `marks_awarded` on all 64, and `correct_count` matches the responses on all 64. 11 attempts have fewer response rows than questions, and all 9 attempts that failed the Q-12 smoke check are among them. So the Q-12 result came from the check's assumption, not from wrong scoring.
- **Unanswered questions are not stored as responses.** For those 11 attempts the number of questions is known only from the attempt's own counts (`answered_count`, `unanswered_count`). A ledger rebuilt from `responses` alone would not see an unanswered question.
- **Preview** (6 of 23) was not re-run. The same cause is likely but not verified.
- **`assessment_results` is an attempt-level summary, not question-level evidence.** It holds 64 rows, the same as the number of submitted attempts. Its columns are identifiers (attempt, assessment, assignment, class, tenant, student), subject code, grade as text, question, answered, correct, incorrect and unanswered counts, score, total marks, percentage, pass mark and result, times, submission reason and status. It carries no per-question data. That its rows correspond one to one with submitted attempts is suggested by the equal count and not verified.

## 6. What this means for Phase 02

See `PHASE_02_DESIGN_NOTES.md` for the design inputs drawn from these results.

1. **The ledger has to add what nothing records today:** an idempotency key, a question-version reference, a snapshot of school and level at the time, an independence flag, and integrity and eligibility status. These fields cannot be filled for history; rows written before the ledger will be marked as lacking them.
2. **The sound backfill source is `responses` joined to `attempts`.** `learning_events` is a thin summary and its independence fields are constants.
3. **Only the challenge engine has competition evidence today.** The first adapter (M4) should cover it. The other engines are empty or absent and can follow when they have data.
4. **School identity is the main gap.** No learner has an institution and 23 of 54 on Production have only a typed school name. A ledger row cannot record "the school at the time" until learners are enrolled in the League hierarchy (Phase 01 backfill, `APPLY_LEAGUE.md`).
5. **Volumes are tiny.** No level has 10 learners with events. Design for correctness and privacy, not scale. A ranking this small could single out individual minors (R-05, OD-13), so a minimum cohort size is needed before anything is shown.
