# Data availability and quality assessment

**Status: schema-level assessment done; measurement of real data NOT done.**
Phase 00 asks for a data quality assessment. The agent has no access to Production, Preview or any copy of learner data (`AGENTS.md` §7), so nothing below is a measured data-quality result. Section 1 states what the schema can and cannot supply. Section 2 is a read-only SQL pack for the owner to run. Section 3 says how to return results safely.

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
- The queries were written from the migrations and **were not executed** by the agent. If one fails on a column name, that is a finding about the live schema (feed it back; see `DEPENDENCY_REGISTER.md` D-02).

## 3. Returning results

Paste the aggregate output into a private document, not the repository. For any group with fewer than 10 learners, replace the number with "<10". The agent will use the results to complete this assessment and to set minimum-evidence rules in Phase 03.

## 4. Provisional data-readiness verdict

**Not ready to design ranking evidence rules.** Three facts are already known without any data: independence cannot be reconstructed for historic events, school-at-the-time cannot be reconstructed for any event, and four evidence stores exist. Everything else depends on the owner's results from section 2.
