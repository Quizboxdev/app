# Phase 03 scope: performance and mastery engine

Status: **proposal for the owner to approve or change. No code, no migration, no flag.** Written 2026-12-04 after Phase 02 slices A to F were built (all merged, nothing is applied anywhere). Updated the same day with the owner's answers to OD-17 to OD-20 (section 5) and a proposed QuizBox subject formula (section 5A).
Sources: plan section 8 and the Phase 03 text of `MASTER_IMPLEMENTATION_PLAN.md`, `GAP_ANALYSIS.md` (QBL-03), `MIGRATION_REGISTER.md` (M5, M6), `PHASE_02_DESIGN_NOTES.md`, `DATA_AVAILABILITY_ASSESSMENT.md`, and the migrations and code named below. Facts below are tagged **(verified)** when read in the repository and **(inferred)** otherwise.

## 1. What Phase 03 must deliver

From the plan: descriptive metrics (8.1, 8.2), subject mastery and the overall QuizBox Mastery Index, QMI (8.3), and the practice, competitive, coverage and growth indices, QPI, QCI, QCOI, QGI (8), all under version-controlled policy (8.6). Deterministic scoring fixtures. Acceptance: every published score is reproducible and passes the approved fixtures.

The eight plan tests, and where this scope puts each:

| Plan test | Built in slice |
|---|---|
| Aggregated accuracy fixture returns 68.75% (10/10, 60/100, 40/50 is 110 of 160, not 80%) | G |
| Growth from 52% to 76% returns 24 percentage points | K |
| Identical input evidence and policy produce identical outputs | G (core), L (stored results) |
| Subject weights must sum to 100% | H |
| Missing required subject evidence produces provisional status | J |
| Repeated easy questions do not generate unlimited mastery credit | I (needs OD-15) |
| Unverified assessments are excluded from official mastery rank | I |
| Equivalent controlled competition evidence is attributed correctly | J (needs OD-07) |

## 2. What Phase 02 already gives it, and what it does not

**Gives (verified):**
- `quizbox_league.evidence_ledger`: one row per graded answer with marks awarded and available, outcome, question and question version, curriculum node, independence, evidence quality (CONTROLLED, SELF_PACED, COMPETITION, UNKNOWN), and a snapshot of market, school, class, level and period. Append-only, idempotent. `evidence_status_events` holds integrity and eligibility over time (none yet means UNREVIEWED and PENDING).
- Writers: backfill and reconcile (slices B, D), live triggers for challenges and attempts (C, D), independence labels (F). All off by default and **not applied anywhere**.
- `quizbox_league.evidence_with_family` (E) for repeat questions; `learner_enrolments` and `academic_periods` (Phase 01).

**Does not give, and Phase 03 depends on it:**
1. **The denominator for unanswered questions.** Plan 8.2 requires unanswered required items to follow the published rules. The ledger can hold an UNANSWERED outcome, but every reader skips unanswered questions and only counts them (slices B and D). Production has 11 of 64 submitted attempts with fewer response rows than questions (verified, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4). Without them, leaving difficult questions blank raises a score. Needs a ledger addition (slice G0) and OD-17.
2. **No link from a ledger row to its assessment or attempt.** `source_ref` is the response id for attempts. Comparing like with like (8.3) needs "which assessment form was this", so a read-time view joining back to `responses`, `attempts` and `assessments` is required, as slice E did for families (inferred design; not built).
3. **No ranked mastery blueprint exists.** The existing `assignment_sections` (`20261055100000_assessment_blueprint.sql`) is a quiz composition (subject and quota per section) for teachers (verified). It has no cognitive-demand or difficulty distribution, no subject weights, no minimum evidence, no retake rule, no validity period (all required by 8.3). "Controlled ranked mastery assessments" as the plan defines them do not exist, so a ranked QMI cannot be fed from them yet. Authoring blueprints is **educator work**, not something an agent can invent (plan 8.4: educator-reviewed blueprints first, no arbitrary difficulty multipliers).
4. **Subject on evidence.** The ledger has the curriculum node, not the subject; the subject comes from the node (inferred; node fill rate on real evidence is unmeasured, and challenge rows may have none).
5. **Question difficulty and cognitive level** exist as free-text columns imported with questions (verified: `cognitive_level`, `difficulty_label`); their fill rate and consistency are unknown.
6. **The real volume is tiny.** Production has 14 learners with events and no level with 10 learners with evidence (verified, assessment 5.2). Only the challenge engine has competition evidence; sponsor, mock and inter-school tables are empty or absent. **Phase 03 can be built and proven on fixtures, but no real learner can have a meaningful ranked index yet**, and nothing should be shown as one.

## 3. Principles for this phase

- The existing `mastery_records` score and `calculateMastery` stay as they are and are never called QMI (`HANDOVER.md`, decision C-08).
- Rules live in the database (`AGENTS.md` 6), as pure deterministic functions of (evidence set, policy version). Everything ships off behind default-off flags `flags.league_scoring_*`.
- Policies are versioned, approved and immutable once approved. A published score records its policy id and a fingerprint of its input evidence. A recomputation never overwrites: it writes a new revision (8.6).
- Missing evidence is never a zero and untested content is never "mastered" (8.3). Status is one of PROVISIONAL, ELIGIBLE (with the reason).
- Disclose the denominator with every figure (8.2). Aggregate marks over marks, never an average of session percentages.
- No empirical difficulty weighting and no IRT claims (8.4). The foundation (item statistics) can be recorded later; nothing here represents it as implemented.
- No ranking, badge or screen in this phase (Phases 05 to 09). Nothing is shown to learners, parents or the public.

## 4. Proposed slices (small pull requests, each flagged, each with its own rollback and tests)

| Slice | Content | Needs from the owner | Blocked by |
|---|---|---|---|
| **G0** | Ledger prerequisite: write UNANSWERED rows (graded 0, OD-17) for questions that were assigned but not answered in a submitted attempt, with their marks available; the readers of slices B and D emit them; the read-time view that links a ledger row to its attempt and assessment | nothing more (OD-17 answered) | A to F applied on Preview to be proven on real data |
| **G** | Descriptive metrics (8.1, 8.2) as pure SQL functions over the ledger: totals, unique questions versus repeated attempts, correct, incorrect, unanswered, aggregate accuracy with disclosed denominator, active days. The **68.75%** fixture | none | G0 for the unanswered counts (the rest can start before) |
| **G1** | **Time to finish a question** (new, from OD-20): a server-side time for every answered question, stored in a private `question_ttf` table, with mean time per subject and per topic and per question (section 5A.4) | confirm 5A.4 | G0 |
| **H** | Scoring policy tables (migration M5): policy, immutable approved versions, effective dates, the formula parameters of 5A (question cap, quotas, coverage threshold, time cap, tie-break order, subject weights summing to 100 at approval), dry-run, approval with audit. Seeds nothing live | OD-18 reading confirmed 2026-12-05, two-administrator approval confirmed; **built, see 4C** | none |
| **I** | Eligible-evidence function for a policy: ledger plus status events plus independence plus quality plus family, applying the OD-15 repeat rule, the OD-16 assisted rule and the OD-07 source rule; unverified evidence excluded | OD-07, OD-15, OD-16 confirmed 2026-12-05; **built, see 4D** | G0, H, Preview numbers from the E and F reports |
| **J** | The sample of up to 50 questions per subject, subject mastery and QMI (migration M6); PROVISIONAL when coverage is short; the system-generated blueprint of OD-19 | confirm 5A | I, G1 |
| **K** | QPI (practice), QCI (competition), QCOI (coverage, as defined in 5A, subject and topic level) and QGI (current minus baseline comparable mastery, in percentage points; refused across incompatible grades, curricula or conditions) | confirm QGI baseline rule | J |
| **L** | Stored results: append-only index results with policy id, input fingerprint and revision number; ranking keys including the time tie-break; reprocessing test (same input gives the same output); recompute as a new revision | none | J, K |
| **M** | Administrator dry-run (counts only) and the human-readable methodology page (8.6). No learner-facing score (**built, see 4H**) | OD-01 | L |

Order: **G0 and H can start now, in parallel (disjoint files); G and G1 follow G0; I to M are sequential.** First pull request proposed: G0.

## 4A. Slice G as built (2026-12-04)

Migration `20261204210000_league_descriptive_metrics.sql`, flag `flags.league_scoring_descriptive` (off). One public function, `league_metrics_for(learner, from, to)`, backed by a private one. It is a description of what the learner did: no score, weight, rank or eligibility. The accuracy is marks over marks across all counted rows (110 of 160 is 68.75%, not the 80% of an average of percentages); unanswered questions are in the denominator (OD-17), with the answered-only reading beside it. Unique questions, repeated answers, question families, active UTC days and sessions are given overall, per kind (practice, competition, assessment) and per source. Integrity `EXCLUDED` rows are left out; everything left out, flagged or unlinked is disclosed (OD-21). Not in this slice, by design: competitions entered or won, curriculum coverage and mastered indicators (they need the policy and indices slices), time to finish (G1), and abandoned sessions (the ledger holds submitted attempts only). The full rules are in `ALGORITHM_GUIDE.md` section 11.1 and a worked sample in 12.6A.

## 4B. Slice G1 as built (2026-12-05)

Migration `20261204220000_league_question_ttf.sql`, flag `flags.league_time_to_finish` (off); the owner confirmed formula 5A.4 on 2026-12-05. The time of an answer is the gap between database stamps (the first from the attempt's start), clamped to 1 to 300 seconds, stored per ledger row in the private append-only `question_ttf` with the raw gap and the browser's figure (for comparison only). It is derived by the live attempt writer in its own exception block, backfilled for attempts already in the ledger by an administrator function, and read through `league_time_for` (overall, per subject, per topic), `league_time_status` and `league_question_time_stats` (mean per question across learners, with a minimum number of learners; not a calibration). Not in this slice: the mean over the counted sample (needs slice J), the tie-break (slice L), the accommodation flag (a condition of slice L), challenge answers (no per-answer stamp). Defaults taken are in OD-22. See `ALGORITHM_GUIDE.md` 11.6 and the sample in 12.6B.

## 4C. Slice H as built (2026-12-05)

Migration `20261204230000_league_scoring_policy.sql`, flag `flags.league_scoring_policy` (off). Three private tables (`scoring_policies`, `scoring_policy_versions`, `scoring_policy_events`), ten functions (create, draft, revise, dry run, approve, reject, retire, active, list, events) and nothing seeded: no policy exists and nothing reads one yet. A version is a DRAFT, then APPROVED by a **different administrator** (a drafter or an editor can never approve, `LG_SELF_APPROVAL`) or REJECTED; a decided version can never change or be deleted. The parameters are those of 5A (`sample_cap` 50, `coverage_threshold_pct` 100, `time_floor_seconds` 1, `time_cap_seconds` 300, `score_decimals` 2, `tiebreak_order`, `level_codes`, `required_subjects` with weights); unknown keys and out-of-range numbers are refused. Approval also needs: weights adding to 100, every subject a real subject with at least one topic and **no more topics than `sample_cap`** (5.2 point 4), known active levels, an effective date of today or later and after every earlier approved version. Quota per topic is `q = ⌊cap ÷ n⌋` with remainder `cap − n·q` (8 topics give 6 and 2 extra), the remainder being given when a learner is evaluated (slice J). The fingerprint is the SHA-256 of the parameters and the date. Defaults taken are recorded as OD-23 and the risk as R-31. Tests: 74, all run on isolated PostgreSQL with stand-in tables, mutation-tested; the rules and a worked sample are in `ALGORITHM_GUIDE.md` 11.2B and 12.6C.

## 4D. Slice I as built (2026-12-05)

Migration `20261205010000_league_scoring_eligibility.sql`, flag `flags.league_scoring_eligibility` (off; needs the hierarchy, ledger and scoring policy flags). One function, `eligibility_rows(parameters, market, period, learner)`, returns every ledger row in scope with the first reason that stops it or none: INTEGRITY_BLOCKED, SOURCE_NOT_COUNTED, ASSISTED_EVIDENCE, INDEPENDENCE_UNKNOWN, ENROLMENT_NOT_ACCEPTED, LEVEL_NOT_IN_POLICY, NO_QUESTION_FAMILY, then REPEAT_IN_FAMILY (the first answered row of a family counts, once per learner and market and period). Four parameters join a policy version through the hooks slice H left (`counted_evidence`, `unknown_independence_before`, `accepted_enrolment_verification`, `repeat_rule`), each checked, with the defaults of OD-07, OD-15 and OD-16 as the owner decided on 2026-12-05. Three readers: `league_eligibility_for` (the learner, an administrator or a guardian with consent), `league_eligibility_preview` (administrators, any version including a draft) and `league_eligibility_report` (administrators, counts only). It writes nothing, scores nobody and seeds only its flag. With the defaults no answer counts yet, because every row written so far has independence UNKNOWN: a policy must set a cut-off date or independence must be recorded. Defaults taken: OD-24; risk R-32. Tests: 53, on isolated PostgreSQL with stand-in tables, mutation-tested; the rules and a worked sample are in `ALGORITHM_GUIDE.md` 11.2C and 12.6D.

## 4E. Slice J as built (2026-12-05)

Migration `20261205020000_league_subject_mastery.sql`, flag `flags.league_scoring_mastery` (off; needs the hierarchy, ledger, scoring policy and eligibility flags). The blueprint of a policy is generated from the topics of each required subject and the sample size (OD-19): `q = floor(cap / n)` per topic, the remainder going to the topics with the largest bank. For each learner the sample is the most recent counted rows (slice I) per topic up to the quota; a subject shows accuracy, questions counted out of required and topics covered out of all, and its mastery only when coverage reaches the policy threshold; QMI is the weighted mean of the subject figures as shown, official only when every subject is. Time is re-clamped to the policy bounds and returned for the ranking keys of slice L, never as part of a score. Four readers: `league_mastery_for` (the learner, an administrator or a guardian with consent), `league_mastery_preview` (administrators, any version), `league_mastery_blueprint` and `league_mastery_report` (counts only). The plan's worked fixture (5A.5) is reproduced by the test: two learners at 82.00 with 1900 and 1550 seconds, and one at 93.33 over 30 of 50 questions, provisional with 60% coverage. Nothing is stored, ranked or shown to a learner, and only the flag is seeded. With the defaults of slice I no answer counts yet, so no learner has a mastery or QMI. Defaults taken: OD-25; risk R-33. Tests: 50, on isolated PostgreSQL with stand-in tables; the rules and a worked sample are in `ALGORITHM_GUIDE.md` 11.2D and 12.6E.

## 4F. Slice K as built (2026-12-05)

Migration `20261205030000_league_scoring_indices.sql`, flag `flags.league_scoring_indices` (off; needs the hierarchy, ledger, scoring policy, eligibility and mastery flags). Two parameters join a policy version through the slice H hooks (`practice_evidence`, `competition_evidence`, each a non-empty list of distinct source and quality pairs). On request and storing nothing it works out, beside QMI, QPI (the QMI formula over the practice evidence), QCI (over the competition evidence), QCOI (the weights times the coverage of each subject, over the QMI evidence, whatever the answers were) and QGI (growth in percentage points: the QMI of the current period minus the QMI of the baseline period, under one policy version). QGI is refused for the same period, for a baseline that does not start first and for a change of level (or answers at two levels in one period), and is provisional when either period has no official QMI. The plan's growth example (52 to 76, +24) is reproduced by the test. Four readers: `league_indices_for`, `league_indices_preview`, `league_growth_for` and `league_growth_preview`. Defaults taken: OD-26; risk R-34. Tests: 57; the rules and a worked sample are in `ALGORITHM_GUIDE.md` 11.2E and 12.6F.

## 4G. Slice L as built (2026-12-05)

Migration `20261205040000_league_scoring_results.sql`, flag `flags.league_scoring_results` (off; needs the flags of slice K as well). One private append-only table, `quizbox_league.index_results`, keeps a result of one index for one learner in one period under one **approved** policy version, with the version and its hash, the figure, the status, the ranking keys (total counted seconds and completion date), the whole explanation, a hash of the inputs, the revision number and the reason. Four administrator functions: `league_results_compute` stores what changed (the same inputs store nothing; a changed input stores revision n + 1 and needs a reason, and the call is refused whole without one; a refused or provisional growth is not stored), `league_results_read`, `league_results_order` (value higher first, then time lower first, then the earlier completion; equal keys share a rank) and `league_results_verify` (recomputes the latest results and says whether they still come out the same). Nothing is shown to a learner, published or ranked across a cohort: cohort rules and publication are Phase 05, and the accommodation flag that removes time from the tie-break is not built. Defaults taken: OD-27; risk R-35. Tests: 50; the rules and a worked sample are in `ALGORITHM_GUIDE.md` 11.2F and 12.6F.

## 4H. Slice M as built (2026-12-05)

Migration `20261205050000_league_scoring_review.sql`, flag `flags.league_scoring_review` (off; needs the flags of slices A to L). No table. One administrator function, `league_scoring_dry_run(version, period, baseline, limit)`, says what working a period out would do, as counts only, and writes nothing (it is declared STABLE, so even an audit row is impossible). It uses the slice K index documents and fingerprints and the slice L stored-result rule, so tests can compare what it predicts with what `league_results_compute` then stores: new, revised and unchanged results and the need for a reason. It works on a draft too (then it says storing is refused for a version that is not approved), reports official and provisional learners per index, the subject that holds them back, the counted answers that have no stored time (the R-35 limit), the growth refusals by reason, and whether the question bank can fill each subject. `limit` looks at a fixed sample of learners (ordered by a hash of the learner id) to keep a first look cheap. The web page `/admin/league/scoring` shows the plain-words methodology of the chosen policy version, written by `lib/league/methodology.ts` from the parameters, beside the dry run. Defaults taken are OD-28: administrators only, counts only, nothing published. Tests: 25 SQL tests (install, off, rollback, grants, STABLE, access, arguments, counts, prediction equals storing, nothing written, no learner in the answer, a fixed sample) and 21 TypeScript tests. **Not done:** a browser check, a whole-market timing, and showing the methodology to learners (Phase 05).
## 5. Decisions

Still open from earlier: **OD-01** mastery band cut-offs, **OD-07** which evidence counts for ranking, **OD-14** minimum cohort size, **OD-15** repeated questions, **OD-16** assisted evidence. The proposal below uses the register's recommended defaults for them and says so where it matters. Slice E and F reports on Preview supply the numbers for OD-15 and OD-16.

### 5.1 Answered by the owner on 2026-12-04, and how I read the answers

| ID | Owner's answer | How it is read and applied | Needs confirming |
|---|---|---|---|
| OD-17 Unanswered required questions | "Unanswered is graded 0." | In every **submitted** attempt, a question that has no answer counts as 0 marks out of its marks, and stays in the denominator. An attempt already records its own unanswered count (`unanswered_count`, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4); whether its total marks include those questions was not checked. An attempt that was never submitted is not evidence. Source and quality labels still decide whether the policy counts it (for example self-paced practice may be left out of the official index by OD-07) | No |
| OD-18 Who approves scoring policies and subject weights | "Quiz/competition creator" | **Reading:** the person or body that creates a quiz or competition (a teacher, a sponsor, an administrator) sets its parameters: which subjects and topics, how many questions, how many marks, and the weights of its subjects. **The formula itself, its limits and the comparability rules stay platform policy**, versioned and immutable once approved (plan 8.6). | **Yes, see 5.2 point 1** |
| OD-19 Who writes the ranked blueprints | "System must auto rank based on parameters" | The system **generates** the blueprint from the creator's parameters and the curriculum (subject, topics, up to 50 questions per subject, even quota per topic) and ranks automatically. No educator authoring step. This **departs from plan 8.4** ("begin with educator-reviewed blueprints"); recorded as an owner decision. Generated blueprints are labelled system-generated, and educator review can be added later without changing the formula | **Yes, see 5.2 point 2** |
| OD-20 Subject mastery formula | Propose a QuizBox formula: cover all topics and the quantity of questions per topic in sampled attempts; at most 50 questions per subject, benchmarked against total score for the highest place; time to finish used to separate equal scores; time per question tracked on each practice attempt and posted to a time-to-finish table that averages per subject and per topic | Proposed in 5A | **Yes** |

### 5.2 Where the answers pull against the plan or each other (please decide)

1. **Creator-set parameters against comparability.** If each teacher sets their own subjects, weights and size, two learners' scores on different quizzes are not comparable (plan 8.3). Recommendation: a quiz feeds the **official** index only when its parameters fall inside the active platform policy (the subject's required topics, the 50-question sample, equal topic quotas); a creator's own weights and marks apply to that quiz's own result and to a class view, not to the market ranking. Without this, rankings can be changed by who made the quiz.
2. **Generated blueprints cannot balance difficulty or cognitive demand.** Their fill rate on questions is unknown and free text (section 2, point 5). The generated blueprint therefore guarantees **topic coverage and quantity**, nothing more. "Comparable" then means "same subject, same topics, same size", and the methodology page must say so. A harder set of 50 questions gives a lower score; the plan forbids adjusting for that with arbitrary multipliers, so none is applied.
3. **Time as a tie-break.** Using time only to separate equal scores keeps it out of the score, as asked. It still rewards speed in the one place where it decides a rank, for children. It is also unfair to a slow connection, a shared device or a learner who needs more time. Recommendation: one tie-break only, a per-question time cap, server-measured time (5A.4), and an accommodation flag that removes time from the tie-break for that learner. Decision for the owner: keep, or end ties with a shared rank.
4. **Fifty questions over many topics.** A subject with 20 topics gets 2 or 3 questions per topic, so a topic score rests on very few answers. Topic figures are shown with their counts and never ranked on their own. A subject with more than 50 required topics cannot be covered by the cap; the policy approval refuses it.

## 5A. Proposed QuizBox subject formula (OD-20), version 0 for approval

Every number in square brackets is a policy parameter, changed only by a new approved policy version, never in code.

**5A.1 The counted sample for one learner, one subject, one policy period**
1. Candidate evidence: ledger rows that are eligible (integrity not flagged or excluded), from the sources and qualities the policy accepts (OD-07), independent only (OD-16 default), including UNANSWERED rows graded 0 (OD-17).
2. One answer per question family, the first (OD-15 default).
3. Topics: the subject's required topics for the learner's level, n of them (n at most 50). Quota per topic q = 50 divided by n, the remainder going to the topics with the most available questions (the same rule the existing teacher blueprint planner uses).
4. Per topic, the counted questions are the most recent first-answers, up to the topic's quota. The sample is at most 50 questions.

**5A.2 Two numbers, always shown together**
- **Accuracy A** = marks awarded over marks available in the sample (plan 8.2, denominator disclosed).
- **Coverage V** = the sum over topics of min(counted in topic, quota) divided by the sum of quotas, as a percentage (50 of 50 with every topic at quota is 100%).
- **Subject mastery (official)** = A, **only when V reaches [100%]**. Below that the subject is **PROVISIONAL** and shows "A over N of 50 questions, k of n topics". A provisional figure never ranks, and is never multiplied by coverage to look like a lower score: missing evidence is not a demonstrated zero (plan 8.3).
- This is how "benchmarked against total score to merit highest place" is met: the highest place needs the **full 50-question benchmark and the highest accuracy on it**.

**5A.3 Overall QMI and ranking**
- **QMI** = the sum over the required subjects of (subject weight times subject mastery). Weights sum to 100 (checked when the policy is approved), equal across required subjects until approved otherwise. QMI is official only when every required subject is official; otherwise PROVISIONAL with the subjects that are missing.
- **Ranking key**, in this order: (1) score at [2] decimals, higher first; (2) **mean time to finish** over the counted questions, lower first (for QMI, the sum of the subjects' total counted time); (3) the date the counted set was completed, earlier first; (4) still equal: shared rank. Time never changes a score.
- Descriptive: the **round time** of each attempt (submitted minus started, both server-side) is reported with the attempt, and the learner's own mean per subject and per topic is shown, but only the tie-break above uses it for ranking.

**5A.4 Time to finish a question (new, slice G1)**
- **Today:** the learner screen measures the seconds itself and sends them with each save (`responses.response_seconds`, `lib/api/assessment.ts`); the database accepts the number as given. A browser's own figure cannot decide a rank (`AGENTS.md` 6: the browser is never trusted for review decisions).
- **Proposal:** at submission, the existing live writer path derives the time of each question on the **server**: the gap between its answer and the previous answer in the same attempt (the first one from the attempt's start), clamped between [1] second and a cap of [300] seconds. It is stored per ledger row in a private table `quizbox_league.question_ttf` (ledger row, seconds, how it was measured: SERVER_GAP, CLIENT or NONE). It is written for practice and for assessment attempts alike, as asked. No new trigger on the answers table.
- **Aggregates (views):** mean per learner per subject, per learner per topic, and the overall mean of the counted sample; and mean per question across all learners, which is the item-statistics foundation the plan asks for in 8.4 (nothing is claimed as calibration).
- **Limits, stated plainly:** a gap includes time away from the screen, answering out of order, and in practice the time spent reading the feedback; a changed answer overwrites the answer time (slice F labels those answers ASSISTED, which the default policy leaves out anyway); an unanswered question has no time and is left out of the means while still scoring 0; the cap bounds the damage of a long pause but not of a very fast guess. A client figure, if present, is kept for comparison only.

**5A.5 Worked fixture (to be turned into the test)** One subject with 10 topics, quota 5 each. Learner X: 50 counted questions, 41 marks of 50 (A = 82%), mean 38 s per question. Learner Y: 50 counted, 41 of 50, mean 31 s. Both V = 100%. X and Y tie on score, so Y ranks above X on mean time. Learner Z: 30 counted over 6 topics, 28 of 30 (A = 93.3%), V = 60%: PROVISIONAL, not ranked, shown as "93.3% over 30 of 50 questions, 6 of 10 topics". The plan's other fixtures (68.75%, growth 52 to 76) are unchanged.

## 6. Risks specific to Phase 03 (to be added to the register when the scope is approved)

- A published score that cannot be reproduced after a policy edit. Mitigation: immutable approved versions, policy id and input fingerprint on every result, revisions instead of overwrites (L).
- Showing a precise-looking index on a handful of learners and a few answers. Mitigation: PROVISIONAL status, minimum evidence per subject, no screens in this phase, and OD-14 before any ranking.
- Unanswered answers dropped silently, which rewards skipping (section 2, point 1). Mitigation: G0 before any index.
- Self-selected practice inflating mastery (R-16). Mitigation: OD-07 default of controlled assessments only for the official index; QPI is reported separately.
- Speed pressure on children from a time tie-break, and unfairness to slow devices, connections and learners who need more time (5.2 point 3). Mitigation: tie-break only, per-question cap, server-measured time, an accommodation flag.
- Creator-set parameters letting the author of a quiz change who ranks first (5.2 point 1). Mitigation: only quizzes inside the active platform policy feed the official index.
- Cost of recomputing across a large ledger. Unmeasured; results are stored (L) and computed per learner and period, not on read.
- Hidden dependency on the real `qb_submit_attempt` and live tables, which no test has exercised (R-26, R-27). Mitigation: owner applies A to F on Preview and reads the reports before I and later.

## 7. Out of scope

Rankings and cohorts (Phase 05), curriculum drill-down and the deficiency engine (Phase 04, which also supplies node-level coverage), badges, dashboards, the trophy cabinet, integrity case handling and disputes (Phase 11), item response theory and test equating, any change to the existing mastery formula or screens.

## 8. What the owner should do next

1. Decide the four points in 5.2 (creator parameters against comparability; generated blueprints cover topics and quantity only; time as a tie-break; fifty questions over many topics) and confirm or change the 5A numbers: 50 questions, coverage threshold 100%, time cap 300 s, two decimals.
2. Say whether G0 starts now. It needs nothing more.
3. Apply Phase 01 and ledger migrations A to F on Preview, run the reports (`league_ledger_family_report`, `league_revision_report`, the attempt-map check) and send the numbers: they settle OD-15 and OD-16 and show how much real evidence exists.
