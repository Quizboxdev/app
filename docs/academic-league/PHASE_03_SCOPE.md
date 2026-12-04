# Phase 03 scope: performance and mastery engine

Status: **proposal for the owner to approve or change. No code, no migration, no flag.** Written 2026-12-04 after Phase 02 slices A to F were built (F is open as pull request 169, nothing is applied anywhere).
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
| **G0** | Ledger prerequisite: write UNANSWERED rows for questions that were assigned but not answered (from `assessment_questions` or the assignment list), with their marks available; the readers of slices B and D emit them; the read-time view that links a ledger row to its attempt and assessment | OD-17 (unanswered rule) | A to F applied on Preview |
| **G** | Descriptive metrics (8.1, 8.2) as pure SQL functions over the ledger: totals, unique questions versus repeated attempts, correct, incorrect, unanswered, aggregate accuracy with disclosed denominator, active days. The **68.75%** fixture. No policy needed | none | G0 for the unanswered counts (the rest can start before) |
| **H** | Scoring policy tables (migration M5): policy, immutable approved versions, effective dates, subject weights (sum to 100 enforced at approval), eligibility thresholds, tie rules, dry-run, approval with audit. Seeds nothing live | OD-18 (who approves, where weights come from), OD-01 (mastery bands) | none |
| **I** | Eligible-evidence view for a policy: ledger plus status events plus independence plus quality plus family, applying the OD-15 repeat rule, the OD-16 assisted rule and the OD-07 source rule; unverified evidence excluded | OD-07, OD-15, OD-16 | G0, H, Preview numbers from the E and F reports |
| **J** | Subject mastery and QMI (migration M6): weighted sum of eligible subject scores; PROVISIONAL when a required subject or minimum evidence is missing; controlled competition evidence attributed only where it meets the comparability rules | OD-19 (blueprint authority), OD-20 (subject score formula) | I |
| **K** | QPI (practice), QCI (competition), QCOI (coverage: tested versus required components, at subject level now, node level in Phase 04) and QGI (current minus baseline comparable mastery, in percentage points; refused across incompatible grades, curricula or conditions) | OD-20 | J |
| **L** | Stored results: append-only index results with policy id, input fingerprint and revision number; reprocessing test (same input gives the same output and the same fingerprint); recompute as a new revision | none | J, K |
| **M** | Administrator dry-run (counts only) and the human-readable methodology page (8.6). No learner-facing score | OD-01 | L |

Order: **G0 and H can start as soon as their decisions are made, in parallel (disjoint files); G follows G0; I to M are sequential.** The first pull request I would open, once OD-17 is answered, is G0; if you prefer to start with something that needs no decision, G (descriptive metrics, aside from the unanswered counts) is the safest first slice.

## 5. Decisions needed (recommended default in the last column, to be confirmed or changed by the owner)

Open from earlier: **OD-01** mastery band cut-offs (plan 80, 68, 54, 40; existing code 85, 68, 40), **OD-07** which evidence counts for ranking, **OD-14** minimum cohort size, **OD-15** repeated questions, **OD-16** assisted evidence. Slice E and F reports on Preview supply the numbers for OD-15 and OD-16.

New, proposed here:

| ID | Decision | Why it matters | Recommended default |
|---|---|---|---|
| OD-17 | **Unanswered required questions.** Does a question the learner never answered in a completed, controlled assessment count as incorrect in the denominator, and what about a timed-out attempt or an attempt not submitted | Plan 8.2 says follow the published rules; the rule does not exist. Without it, skipping hard questions raises the score | In a submitted controlled assessment, an unanswered required question counts as 0 of its marks, in the denominator. In practice (self-paced) it is not evidence. An attempt that was not submitted is not evidence |
| OD-18 | **Who approves a scoring policy and where subject weights come from** (an educator panel, the owner, an authority's published weights) | Weights decide every ranking; the plan says they must be configurable and version-controlled but not who sets them | Owner approves a policy on the advice of named educators; the approving person and date are recorded; weights default to equal across the required subjects of the level until approved |
| OD-19 | **Who writes and reviews the ranked assessment blueprints** and for which levels and subjects first | No ranked, comparable assessment exists today (section 2, point 3). Without blueprints QMI stays PROVISIONAL for everyone | Start with one level and the core subjects of the pilot (Phase 13); educators draft, the owner approves; build the blueprint schema in J, not before it is needed |
| OD-20 | **The subject mastery formula** inside an approved policy: all eligible marks in a period over marks available, or most recent assessment, or a recency-weighted blend; the evidence period (term, year, rolling) and the minimum evidence per subject | Defines what the number means; the plan states the principle (comparable assessments, no arbitrary multipliers) but not the formula | Marks awarded over marks available across eligible comparable evidence in the policy's period, with a minimum number of questions per subject below which the subject is PROVISIONAL; no recency weighting until data supports one |

## 6. Risks specific to Phase 03 (to be added to the register when the scope is approved)

- A published score that cannot be reproduced after a policy edit. Mitigation: immutable approved versions, policy id and input fingerprint on every result, revisions instead of overwrites (L).
- Showing a precise-looking index on a handful of learners and a few answers. Mitigation: PROVISIONAL status, minimum evidence per subject, no screens in this phase, and OD-14 before any ranking.
- Unanswered answers dropped silently, which rewards skipping (section 2, point 1). Mitigation: G0 before any index.
- Self-selected practice inflating mastery (R-16). Mitigation: OD-07 default of controlled assessments only for the official index; QPI is reported separately.
- Cost of recomputing across a large ledger. Unmeasured; results are stored (L) and computed per learner and period, not on read.
- Hidden dependency on the real `qb_submit_attempt` and live tables, which no test has exercised (R-26, R-27). Mitigation: owner applies A to F on Preview and reads the reports before I and later.

## 7. Out of scope

Rankings and cohorts (Phase 05), curriculum drill-down and the deficiency engine (Phase 04, which also supplies node-level coverage), badges, dashboards, the trophy cabinet, integrity case handling and disputes (Phase 11), item response theory and test equating, any change to the existing mastery formula or screens.

## 8. What the owner should do next

1. Approve, change or reject this scope.
2. Answer **OD-17** (it unlocks G0), and say whether to start with G0 or with G.
3. Apply Phase 01 and ledger migrations A to F on Preview, run the reports (`league_ledger_family_report`, `league_revision_report`, the attempt-map check), and send the numbers: they settle OD-15 and OD-16 and tell us how much real evidence exists.
4. Name who can speak for educators on OD-18 and OD-19. These two cannot be settled by code.
