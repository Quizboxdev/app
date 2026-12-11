# The Academic League algorithm guide

**Purpose.** This is the one document that explains how the League decides things: where every figure comes from, which rule produced it, which database table holds the record, and how anyone who disputes a figure can check it. It is written for an owner, a school, a parent, a regulator or an auditor, not only for developers. It is a **living document**: every pull request that changes how the League behaves must change this guide in the same pull request (section 16).

**Status labels used throughout**

| Label | Meaning |
|---|---|
| **BUILT** | In the repository, covered by tests on isolated PostgreSQL. **Not yet applied to Preview or Production** unless section 15 says so. |
| **SPECIFIED** | Decided or accepted by the owner and written down with its formula, but no code yet. Nothing here produces a figure today. |
| **OPEN** | Waiting for an owner decision; the guide says what is assumed meanwhile. |

**What the tests prove, and what they do not.** Every BUILT rule is exercised on isolated PostgreSQL with stand-in versions of the app's own tables (`attempts`, `responses`, `assessments` and so on). The real submit functions and real tables have not been exercised by these tests. The records printed in section 12 are read back from such a run (`lib/core/league-algorithm-guide-sql.test.ts`); they are **sample data for two invented learners, not production records**.

---

## 1. The pipeline in one picture

```
 existing app tables                private schema quizbox_league                      (not built yet)
 ───────────────────                ─────────────────────────────                     ───────────────
 attempts, responses,   readers     evidence_ledger  ◄── append-only facts            scoring policy (M5)
 assessments,         ───────────►  (one row per       │                                    │
 challenge_attempts   (section 5)    question)          ├─ evidence_status_events      eligible evidence (I)
        │                                  ▲            │   (review: integrity,             │
        │ live writers (section 6)         │            │    eligibility)              subject sample, A, V,
        └──────────────────────────────────┘            ├─ response_revisions               QMI, QPI, QCI (J, K)
 student_profiles,   sync / backfill        learner_    │   (answer changed after           │
 class_memberships ─────────────────────►  enrolments   │    feedback)                 stored results + rank
                      (section 3)           academic_   └─ views: evidence_with_family,     key (L)
                                            periods        evidence_with_attempt
```

Three rules hold everywhere:

1. **Facts first, decisions later.** The ledger records what happened (which question, right or wrong, how many marks, when, under which label). It never decides what counts for a ranking. That is the job of a versioned scoring policy (section 11), so a rule can change without rewriting history.
2. **The browser is never trusted.** Every rule runs in the database. Tables in `quizbox_league` cannot be read by a browser at all; a signed-in user can only call a small set of `public.league_*` functions, each of which checks who is asking.
3. **Nothing is silently guessed.** Where the data cannot tell (is this learner's school proven? was the answer given without help?), the record says `UNKNOWN`, `RECONSTRUCTED` or `SELF_DECLARED`, never a guess dressed as a fact.

## 2. Guarantees you can check

| Guarantee | How it is enforced | Where to look |
|---|---|---|
| A ledger row is never edited or deleted | Database triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` (`LG_LEDGER_IMMUTABLE`). The only delete allowed is the cascade when the learner's account itself is removed | `evidence_ledger_guard`, `evidence_ledger_truncate_guard`; test "the ledger is append-only" |
| A retry cannot change history | `ledger_append` is idempotent on `(source, source_ref)`. A repeat with different facts is refused (`LG_LEDGER_CONFLICT`), never merged | `quizbox_league.ledger_append` |
| A correction is a new record | Reviews are rows in `evidence_status_events`; the latest is the status. The evidence row is untouched | section 8 |
| Enrolment history is never rewritten | A row can be closed once; two rows of one learner can never overlap (`LG_ENROLMENT_OVERLAP`) | `enrolment_guard` |
| Everything new is off until switched on | Every behaviour sits behind a default-off flag in `platform_settings` (section 14) | Admin, Feature switches |
| A failure in the League can never block a learner | Live writers run in one exception block; a failure is logged and swallowed, the learner's save or submission goes through | `ledger_live_failures`, `league_ledger_live_status()` |
| An approved policy never changes, and no one approves their own | A database trigger refuses any update or delete of an approved or rejected policy version (`LG_POLICY_IMMUTABLE`); the administrator who drafted or edited a version cannot approve it (`LG_SELF_APPROVAL`) | `policy_version_guard`, `league_policy_approve`; section 11.2B |
| Every answer has a stated reason for counting or not | One function, `eligibility_rows`, returns for every ledger row the first reason that stops it, or none; the tests prove each reason and their order, and the result is shown for any learner and any version before approval | `quizbox_league.eligibility_rows`, `league_eligibility_preview`; section 11.2C |
| A subject score never hides missing evidence | A subject's mastery is empty unless its coverage reaches the policy's threshold; the accuracy is always shown with the questions and topics behind it; QMI is empty unless every required subject is official and the weights add to 100 | `quizbox_league.mastery_subject_rows`, `league_mastery_preview`; section 11.2D |
| A stored result is evidence and is never edited | Updates, deletes and truncates of `index_results` are refused (`LG_RESULT_IMMUTABLE`; the only delete is the cascade when the learner's account is removed); a correction is a new revision with a reason; every row names the approved policy version and its hash, and a hash of the inputs; `league_results_verify` recomputes and says whether a result still comes out the same | `index_results_guard`, `league_results_compute`, `league_results_verify`; section 11.2F |
| A dry run changes nothing and shows no learner | `league_scoring_dry_run` is `STABLE`, writes no row and no audit entry, and returns counts only (no learner id, no learner's figure); it uses the same functions as the stored-results call, and tests compare what it predicts with what storing does | `league_scoring_dry_run`; section 11.2G |
| A drill-down changes nothing and every figure reconciles | `league_curriculum_drilldown` and `league_curriculum_shape` are `STABLE`, write no row and no audit entry; a node equals its own answers plus its children, a shared answer adds nothing, and a node with no evidence shows no answer rather than zero | section 11.2H, `league-curriculum-drilldown-sql.test.ts` |
| Sufficiency reads change nothing; thresholds are append-only and one correct answer never verifies | `league_curriculum_sufficiency` and `league_curriculum_thresholds_get` are `STABLE` and write nothing; `league_curriculum_thresholds_set` writes one row and one audit entry; the table refuses update, delete and truncate; no minimum below 2 questions is accepted; no existing function, table or fingerprint changes | section 11.2I, `league-curriculum-sufficiency-sql.test.ts` |
| Remediation history records only derived transitions | Assignments and eligible evidence prove each transition, while the count read omits identities | Section 11.2K, slice Q SQL tests |
| Deficiency reads change nothing, name no learner in the counts, and never call thin evidence a deficiency | `league_curriculum_deficiencies` and `league_curriculum_deficiency_counts` are `STABLE` and write nothing, not even an audit row; a node with too little evidence is a gap, never a deficiency; a node with no bank question is not recommended; the recommendation is a fixed object; no existing function, table or fingerprint changes | section 11.2J, `league-curriculum-deficiency-sql.test.ts` |
| A trophy never disappears | `league_trophy_cabinet` reads only the award rows, so promotions, transfers and membership changes cannot remove one; an ended period makes it ARCHIVED, never deleted. The revocation reason is never returned to the learner | section 11.2O, `league-trophy-cabinet-sql.test.ts` |
| A passport is a reading, never a rewriting | `league_academic_passport` reads the append-only enrolment ledger and the finalized awards; it writes nothing, and the highest badge per scope ignores revoked and superseded awards | section 11.2P, `league-academic-passport-sql.test.ts` |
| A review decision is added, never edited, and a hold really stops the next step | Updates, deletes and truncates of the six integrity tables are refused (`LG_INTEGRITY_IMMUTABLE`); while the switch is on, a held learner cannot be issued a badge and a leaderboard holding their row cannot be approved or published (`LG_HELD`); a learner or guardian is never sent an internal reason | section 11.2V, `league-integrity-sql.test.ts` |
| A subject history shows only confirmed results of finished terms | `league_passport_mastery` reads the append-only stored results; it shows a term only after it has ended and only if the latest stored overall result is OFFICIAL, and a subject without enough evidence never carries a mastery figure | section 11.2Q, `league-passport-mastery-sql.test.ts` |
| Passport activity is a record, not a score, and hides review state | `league_passport_activity` counts what the evidence ledger holds per term and kind of activity; it applies no policy, never feeds a ranking, and silently leaves out rows an integrity review has flagged or excluded | section 11.2R, `league-passport-activity-sql.test.ts` |
| Passport growth shows only stored official results of finished terms | `league_passport_growth` reads the append-only stored growth results; it shows a comparison only when both terms have ended, and returns the change and the two overall figures exactly as stored, never recomputed | section 11.2S, `league-passport-growth-sql.test.ts` |
| A milestone never reveals a live position or another learner | `league_milestones` is `STABLE`, writes nothing, ranks nobody and returns only the learner's own confirmed badge ranks, official result and open topics | section 11.2T, `league-milestones-sql.test.ts` |
| A public board is an approved snapshot with no learner id | The public readers read only the snapshot rows and return rank, display name, value, tie, movement and badge code; the tables have no client grant | section 11.2U, `league-publication-sql.test.ts` |
| Publication reads are for administrators and change nothing | `league_publication_list` and `league_publication_rows` are `STABLE`, behind the four publication switches and the administrator check, and return no learner id | section 11.2X, `league-publication-admin-sql.test.ts` |
| No browser can read the tables | `revoke all` on the schema and every table; row-level security on; tests check the grants | tests on every migration |

## 3. Layer 1: the hierarchy (BUILT, Phase 01)

Purpose: so that "which cohort was this learner in on that date" has exactly one answer, and history is never rewritten.

| Table (`quizbox_league.`) | What a row is | Key columns |
|---|---|---|
| `regions`, `districts` | A region of a market, a district of a region | `market_id`, `key`, `name`, `is_active` |
| `institution_geo` | Which market, region and district a school belongs to | `institution_id` (one row per school), `source` (`AUTO_TEXT` mapped from the old free text, or `ADMIN`) |
| `academic_periods` | A term of an academic year in a market | `academic_year`, `term` (1 to 4), `starts_on`, `ends_on`; two periods of one market cannot overlap |
| `learner_enrolments` | A learner's place (school, class, level, section) for the half-open date range `[valid_from, valid_to)` | `verification` (`VERIFIED`, `SELF_DECLARED`, `RECONSTRUCTED`), `source`, `end_reason`, `valid_to` null while current |

**Rules**

- *One current row.* A learner has at most one enrolment with `valid_to` null (unique index `learner_enrolments_one_current`).
- *Half-open dates.* An enrolment covers date `d` when `valid_from ≤ d < valid_to` (`valid_to` null means open). No two rows of one learner overlap.
- *A change closes and opens.* Moving school, class or level closes the current row (`end_reason` `TRANSFER`, `PROMOTION`, `CLASS_CHANGE`, `CORRECTION` or `WITHDRAWN`) and opens a new one. If the current row started today, the change takes effect the day after it started, because a row cannot be empty.
- *Proof is stated.* `VERIFIED` requires a school link (database check). A row rebuilt from old data is always `RECONSTRUCTED` (decision C-11): its dates, and sometimes its school, are inferred.
- **Backfill (slice B)** places every active student who has no enrolment. School: the student's institution, else the school picked in the directory, else the institution of their active class. Class: the most recently joined active class that belongs to that school and matches the level. Level: must exist in `academic_levels` (the legacy code `B10` means `SHS1`). Market: the school's mapping, else the profile's primary or default market, else the only active membership. Start date: the latest promotion into the level, else the class-join date, else the profile's creation date (never later than today). A learner who cannot be placed without guessing is **skipped and reported** (`LEVEL_UNKNOWN`, `MARKET_UNKNOWN`, `MARKET_CONFLICT`), never guessed.
- **Sync (slice C)** keeps the current row in step with `student_profiles` and `class_memberships` by deferred triggers (flag `flags.league_enrolment_sync`). A failure inside the sync is recorded in the audit log as `league.sync_failed` and the original write still succeeds.

## 4. Layer 2: the evidence ledger (BUILT, Phase 02 slice A)

`quizbox_league.evidence_ledger` holds **one row per question per learner per source reference**. It is the only table later scores are computed from.

| Column | Meaning | Allowed values and rule |
|---|---|---|
| `learner_user_id` | Whose evidence | deleted with the learner's account |
| `source`, `source_ref` | Which engine, and the id of the thing in it | `source` ∈ `PRACTICE`, `ASSIGNMENT`, `CHALLENGE`, `SPONSOR`, `INTERSCHOOL`, `MOCK`. `(source, source_ref)` is **unique** |
| `occurred_at` | When the answer was given (or the attempt submitted, for a question never reached) | UTC |
| `question_id`, `question_version_id`, `curriculum_node_id` | What was asked. No foreign keys: evidence must outlive content changes | null when unknown |
| `outcome` | `CORRECT`, `INCORRECT` or `UNANSWERED` | `CORRECT` needs `marks_awarded > 0` (or nothing available) |
| `marks_awarded`, `marks_available` | The numerator and denominator of this question | `0 ≤ marks_awarded ≤ marks_available` |
| `response_seconds` | The learner screen's own timer, as sent | **not trusted**; see section 11.6 |
| `independence` | `INDEPENDENT`, `ASSISTED`, `UNKNOWN` | section 5.5 |
| `evidence_quality` | `CONTROLLED`, `SELF_PACED`, `COMPETITION`, `UNKNOWN` | section 5.1 |
| `enrolment_id`, `market_id`, `institution_id`, `class_id`, `level_code`, `enrolment_verification`, `period_id` | **Snapshot** of where the learner stood on the evidence date | section 4.1 |

### 4.1 The snapshot rule (formula)

For a row with evidence date `d = (occurred_at at UTC)::date`:

```
enrolment = the learner's enrolment e with  e.valid_from ≤ d < coalesce(e.valid_to, ∞)      (at most one exists)
period    = the period p of enrolment.market_id with  p.starts_on ≤ d < p.ends_on             (null if none)
```

The snapshot is copied once, when the row is written, and is never accepted from the caller. If the learner had no enrolment that day, all snapshot columns are null (a database check keeps `enrolment_id`, `level_code` and `market_id` null together). Because history is copied, a later transfer or promotion never moves old evidence to a new cohort.

### 4.2 The writer

`quizbox_league.ledger_append(...)` is the **only** writer. It is internal (no browser role can call it), does nothing when the ledger flag is off, and works as follows:

1. Compute the snapshot (4.1).
2. `insert ... on conflict (source, source_ref) do nothing`.
3. If the row already existed, compare learner, time, outcome, marks, question, version, independence and quality. Any difference raises `LG_LEDGER_CONFLICT`; no difference returns the existing row with `created = false`.

## 5. Layer 3: the readers (BUILT, slices B, D, F, G0)

A **reader** turns the app's own tables into ledger facts. Readers are private read-only functions; the live writers (section 6) and the backfill both call the same readers, so a fact is written the same way whenever it is written. A reader's decision for each row is therefore the algorithm for what the ledger says about an answer.

### 5.1 Which source and which quality

Only **submitted** attempts are read. For each attempt, the first matching line wins:

| If the attempt's assessment … | `source` | `evidence_quality` |
|---|---|---|
| has a competition snapshot | `SPONSOR` | `COMPETITION` |
| is a mock exam (`MOCK_EXAM`) | `MOCK` | `SELF_PACED` |
| is a self practice (`SELF_PRACTICE`) | `PRACTICE` | `SELF_PACED` |
| has an assignment, allocation or scheduled assignment (or says `ASSIGNMENT`) | `ASSIGNMENT` | `CONTROLLED` if the assignment's mode is `ASSESSMENT`; `SELF_PACED` if its mode is `PRACTICE`; `UNKNOWN` with no assignment |
| none of the above | `UNCLASSIFIED` | row is **skipped** (never guessed) |

Challenge attempts (submitted and not expired) are `CHALLENGE` / `COMPETITION`.

### 5.2 Outcome and marks (decision table, OD-17)

| The response row … | `outcome` | `marks_awarded` | Written? |
|---|---|---|---|
| is graded and correct | `CORRECT` | the marks the grader gave | yes |
| is graded and wrong | `INCORRECT` | the marks the grader gave (normally 0) | yes |
| is **blank**: never graded, empty text answer, and the value is empty or JSON `null` | `UNANSWERED` | **0** | yes |
| has an answer but was **never graded** | skipped as `NOT_GRADED` | n/a | no: an answer that was not marked is not turned into a zero |
| does not exist, for a question the assessment lists | `UNANSWERED` | **0** | yes, with `source_ref = <attempt id>:<question id>` |

The owner's decision OD-17 is: *an unanswered question in a submitted attempt is graded 0 and stays in the denominator.* An attempt that was never submitted is not evidence. The case is real: the owner's read-only profile of Production on 2026-12-04 found submitted attempts with questions that have no `responses` row at all (11 of 64 attempts, `DATA_AVAILABILITY_ASSESSMENT.md` 5.4), which is why the missing-row case is read from the assessment's own question list. A question that was never part of any attempt is **missing evidence, not a zero** (plan 8.3); only a question that was part of a submitted attempt can score 0.

**Marks available** for a question: the assessment's `marks_snapshot`, else the assignment's list (`assignment_question_versions.marks`), else `1`. A question listed twice in an assessment is counted once.

Challenge questions: `UNANSWERED` (0 of 1) when no option was chosen, otherwise `CORRECT` (1 of 1) or `INCORRECT` (0 of 1). A challenge question with no response row is not seen, because a challenge has no question list to compare against (documented limit).

### 5.3 Time of the evidence

`occurred_at = coalesce(answered_at, attempt.submitted_at)`. A question never reached takes the submit time. A row with neither is skipped (`NO_TIME`).

### 5.4 Skip reasons (a row that is not written, and why)

| `skip_reason` | When | Counted where |
|---|---|---|
| `UNCLASSIFIED` | the attempt is none of the kinds in 5.1 | preview and reconcile |
| `NOT_GRADED` | an answer is present but has no grade | preview and reconcile |
| `NO_TIME` | no answer time and no submit time | preview and reconcile |
| `INCONSISTENT_MARKS` | a graded row has negative marks, more marks than available, or `CORRECT` with 0 marks | preview and reconcile |

Skipped rows are **counted and reported, never silently dropped** (`league_ledger_backfill_preview`, `league_ledger_reconcile`).

### 5.5 Independence (slice F)

`independence` says whether the learner worked alone. What the code shows: there is no hint request; a hint is returned only **after** an answer. The one way an answer can be assisted by the platform is to answer again after the feedback. The database records exactly that.

| Condition (first that applies) | `independence` |
|---|---|
| the row is blank or ungraded | `UNKNOWN` (nothing was observed) |
| a row exists in `response_revisions` for the response | `ASSISTED` |
| a `REVISION` capture failure was logged for the response | `UNKNOWN` |
| the capture was **on** from the moment the answer was given until the attempt was submitted (a row in `revision_capture_windows` covers the span) | `INDEPENDENT` |
| otherwise (older evidence, capture off) | `UNKNOWN` |

So `INDEPENDENT` is claimed only when it could have been observed. Challenge answers stay `UNKNOWN` (no re-answer exists there). Help from outside the platform cannot be seen at all.

## 6. Layer 4: how evidence is written (BUILT, slices B to D)

| Writer | Trigger | Flag |
|---|---|---|
| **Backfill** (history) | an administrator runs `league_ledger_backfill_preview()` (dry run, counts, reasons) then `league_ledger_backfill_apply(true, batch)` (batched, needs confirmation) | `flags.league_evidence_ledger` |
| **Live, challenges** | `AFTER UPDATE` trigger on `public.challenge_attempts` when it is submitted | `flags.league_ledger_live` |
| **Live, attempts** | `AFTER UPDATE OF status` trigger on `public.attempts`, only when the status becomes `submitted` | `flags.league_ledger_live_attempts` |
| **Reconcile** | `league_ledger_reconcile()` per source: `missing_from_ledger`, `differs_from_source`, `ledger_without_source`, skipped by reason | read-only |

**Isolation pattern (every live writer).** One exception block around the whole body. On any failure a row is inserted in `quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message)` (identifiers and a short database message, never an answer or a name), and if even that fails it is swallowed. The learner's submission is never delayed or broken. `league_ledger_live_status()` shows the failure counts by source; they must be 0 before the ledger is relied on.

**Same facts, same row.** Live writer and backfill call the same reader and the same `ledger_append`, so a row written live and a row backfilled later are identical, and the second one is a no-op.

## 7. Layer 5: the independence capture tables (BUILT, slice F)

| Table | Row | Written by |
|---|---|---|
| `response_revisions` | One per response whose **answer was changed after it had been graded**: `revisions` (count), `first_is_correct` (the first graded outcome), first and last time. An unchanged answer leaves **no** row | trigger on `public.responses` (`AFTER UPDATE`, `WHEN old.is_correct is not null and the answer differs`), flag `flags.league_response_revisions` |
| `revision_capture_windows` | When the capture was on: `started_at`, `ended_at` | trigger on `platform_settings` for that one flag; fails loudly on purpose, so a window cannot stay open while the capture is off |

Why the windows matter: without them a missing revision row would not mean "not changed", it could mean "the capture was off". An answer is called `INDEPENDENT` only inside a window.

## 8. Layer 6: integrity and eligibility (BUILT, slice A)

`quizbox_league.evidence_status_events` holds the review history of an evidence row: `integrity_status` ∈ `UNREVIEWED`, `CLEAR`, `FLAGGED`, `EXCLUDED`; `eligibility` ∈ `PENDING`, `ELIGIBLE`, `INELIGIBLE`; a mandatory `reason` (3 to 500 characters); who set it and when.

```
current status of a ledger row  =  its event with the highest seq
                                   (no event  ⇒  UNREVIEWED and PENDING)
```

An administrator records a decision with `league_ledger_set_status(...)`; it appends an event and writes an audit-log entry. **The evidence row is never edited**, so a decision, and a reversal of it, are both on the record (see the sample in section 12). Phase 11 (section 11.2V) builds the review queue on this table and copies every such decision into the integrity trail.

## 9. Layer 7: question families and repetition (BUILT, slice E)

A learner answering the same question, or a copy of it, many times must not collect unlimited credit (plan 8.3). The view `quizbox_league.evidence_with_family` gives each ledger row its **family key**:

```
family_key = the question's duplicate_group_id (the bank's grouping of copies and near copies)
             if it has none:  'q:' + question_id          (a question with no group is its own family)
             if the question is missing from the bank:  null   (counted separately, never merged)
```

The family is **read when asked, not stored**, so a duplicate found later counts from then on and the append-only ledger is never touched. Limits: the bank groups copies per market and tenant; identical and near-identical wording only (no semantic equivalence). `league_ledger_family_report()` (administrators, counts only) shows how much evidence is the same question again. **How repeats are credited is not decided here: it is the rule of section 11.2C** (OD-15, confirmed on 2026-12-05: the first answer counts).

## 10. Layer 8: from a ledger row back to its attempt (BUILT, slice G0)

The view `quizbox_league.evidence_with_attempt` gives each ledger row its attempt, assessment and assignment (or challenge attempt), computed from `source_ref`: a 36-character id is a response (`RESPONSE`), `uuid:uuid` is an attempt and question pair (`PAIR`, an unanswered question or a challenge answer); anything else reads as no link. This is how an auditor goes from a figure to the attempt behind it, and how a later rule can keep an attempt's unanswered rows together with its answered rows.

## 11. Layer 9: figures, scores, indices and ranking (11.1, 11.2B to 11.2G, 11.3, 11.4, 11.5, 11.6, 11.7 and 11.9 BUILT, Phase 03)

> **Built: 11.1 (descriptive figures), 11.2B (the policy that holds the parameters), 11.2C (which evidence counts), 11.2D with 11.3 and 11.4 (the counted sample, subject mastery and QMI), 11.2E with 11.7 (the practice, competition, coverage and growth indices), 11.2F with 11.5 (stored results, revisions and the ranking keys) and 11.6 (time to finish a question). 11.1 and 11.6 describe; 11.2B holds rules, 11.2C says which answers may count, 11.2D and 11.2E compute the indices on request, and 11.2F stores them for administrators: **nothing is published, shown to a learner, ranked across a cohort or turned into a badge yet** (cohort rules and publication are Phase 05, screens later phases).** The numbers marked [ ] are policy parameters: they live in a versioned, approved, immutable scoring policy (11.2B), never in code. No policy is seeded, and only the readers of slices J, K and L (11.2D to 11.2F) read one. The owner accepted these defaults on 2026-12-04 (`PHASE_03_SCOPE.md` 5.1, 5.2, 5A). Where a number is still a proposal it says so.

### 11.1 Descriptive metrics (plan 8.1 and 8.2) (BUILT, slice G, flag `flags.league_scoring_descriptive`)

`public.league_metrics_for(learner, from, to)` returns the figures one learner's ledger rows support, as one document. A learner reads their own; a guardian reads them only while a consented link allows viewing progress; an administrator reads any; **anyone else gets an empty object**, which does not reveal whether the learner has evidence. These are **descriptions of what the learner did**, not scores: nothing is ranked, weighted or graded, and the figures never decide eligibility for a ranking (that is the scoring policy's job).

```
accuracy_pct          =  round( Σ marks_awarded  ÷  Σ marks_available × 100 , 2 )          (marks over marks; null when Σ marks_available = 0)
accuracy_answered_pct =  the same over ANSWERED rows only (outcome CORRECT or INCORRECT)    (shown beside it, so both readings are visible)
practice, competition and combined accuracy = the same formula over those rows: an aggregate, never an average of percentages
```

Every percentage is returned with its denominator (`marks_available`, `answered_marks_available`). **Fixture, reproduced by the test:** assessments of 10 of 10, 60 of 100 and 40 of 50 are 110 ÷ 160 = **68.75%**, not (100 + 60 + 80) ÷ 3 = 80%. Unanswered questions are in the denominator (OD-17): 2 right, 2 wrong and 2 left blank, one mark each, is 2 ÷ 6 = 33.33% overall and 2 ÷ 4 = 50% of what was answered.

| Figure | Definition |
|---|---|
| `rows`, `answered`, `correct`, `incorrect`, `unanswered` | counts of ledger rows by outcome (`answered = correct + incorrect`) |
| `unique_questions_answered` | distinct questions among answered rows |
| `unique_families_answered` | distinct question families (section 9) among answered rows: a copy is a new question, not a new family |
| `repeat_answers` | answered rows that have a question, minus the distinct questions among them (3 answers to one question: 1 unique, 2 repeats) |
| `answers_without_question` | answered rows whose question is not linked to the bank (some challenge questions); they are not in the unique or repeat figures |
| `active_days` | distinct **UTC** dates of answered rows (a blank or never-reached question is not learning activity) |
| `sessions` | distinct submitted attempts, or challenge attempts, with at least one row; found through the attempt link (section 10) |
| `first_answer_at`, `last_answer_at` | earliest and latest answered row |
| `by_kind` | `practice` (source `PRACTICE`), `competition` (`CHALLENGE`, `SPONSOR`, `INTERSCHOOL`), `assessment` (`ASSIGNMENT`, `MOCK`), each with the block above |
| `by_source` | the same block per source |
| `disclosure` | `rows_in_range`; `excluded_rows` (left out); `flagged_rows` (kept); `rows_without_attempt_link` (in the totals, not in sessions); counted rows by `independence` and by `evidence_quality` |

**Which rows are counted.** All rows of the learner in the date range (both end dates included, UTC), except rows whose **latest** review says integrity `EXCLUDED` (section 8). A `FLAGGED` row stays counted until a reviewer excludes it, and is disclosed. A row excluded and then cleared is counted again (the latest event wins). Independence, quality and eligibility do **not** change a descriptive figure; they are disclosed so a reader can see how much of it is `ASSISTED` or `UNKNOWN`.

**Limits.** The ledger holds only **submitted** attempts, so abandoned sessions are not in it and "total sessions" cannot be given. Competitions entered or won, curriculum coverage, mastered indicators and ranks need other tables and later slices. Days are UTC, not the learner's local day. The figures are only as complete as the ledger: evidence from attempts that no live writer or backfill has written is absent. Reading cost on a large ledger has not been measured.

### 11.2 The counted sample for one learner, one subject, one policy period (slice J)

1. **Candidate evidence:** ledger rows that are eligible (integrity not `FLAGGED` or `EXCLUDED`), from the sources and qualities the policy accepts (OD-07), independent only (OD-16 default), **including `UNANSWERED` rows graded 0** (OD-17). **Built: section 11.2C.**
2. **One answer per question family**, the first (OD-15 default). **Built: section 11.2C.**
3. **Topics:** the subject's required topics, `n` of them (`n ≤ 50`; a policy for a subject with more is refused at approval). **Quota per topic** `q = ⌊50 ÷ n⌋`; the remainder `r = 50 − n·⌊50 ÷ n⌋` goes one each to the `r` topics with the most available questions. Example: `n = 8` gives six topics of 6 and two of 7 (6·6 + 2·7 = 50). **Built: section 11.2D** (with every topic below the subject, since no list of required topics per level exists).
4. **Per topic**, the counted questions are the most recent first answers, up to that topic's quota. The sample is at most **[50]** questions. **Built: section 11.2D.**

### 11.2B The scoring policy: parameters, quotas, approval (BUILT, slice H, flag `flags.league_scoring_policy`)

A **policy** is a named set of parameters for a market (for example code `quizbox-subject`). It has **versions**; a version is a DRAFT until a second administrator approves it (APPROVED) or rejects it (REJECTED). **An approved or rejected version never changes again**: to change a rule, draft a new version with a later effective date. Nothing is seeded: until an administrator creates, drafts and approves one, no policy exists, and no ranking reads one yet.

**The parameters (schema version 1).** A key that is not in this table, a wrong type, or a number outside its range is refused when the draft is saved.

| Key | Meaning | Default (accepted 2026-12-04) | Allowed |
|---|---|---|---|
| `sample_cap` | Questions counted per subject | 50 | whole number 1 to 100 |
| `coverage_threshold_pct` | Coverage V needed before a subject score is official | 100 | above 0, at most 100 |
| `time_floor_seconds`, `time_cap_seconds` | Bounds of the time of one answer (11.6) | 1 and 300 | floor 0 or more, cap 1 to 3600, floor not above cap |
| `score_decimals` | Decimals of a score | 2 | 0 to 4 |
| `tiebreak_order` | Order of the ranking key (11.5) | `SCORE`, `MEAN_TIME`, `COMPLETION_DATE`, `SHARED_RANK` | a permutation of these four with `SCORE` first |
| `level_codes` | The academic levels the policy covers | none (required for approval) | non-empty, no repeats, each an active level |
| `required_subjects` | List of `{subject_node_id, weight}` | none (required for approval) | each a subject node of the curriculum, weight above 0 and at most 100, no subject twice |

**Weights.** The weights must add to exactly **100** when the version is approved (a draft may be incomplete). Example: Mathematics 50 and English 50.

**Quota per topic (formula).** A subject with `n` topics gets
```
q = ⌊ sample_cap ÷ n ⌋            r = sample_cap − n × q         (r goes to the r topics with the most available questions, decided when a learner is evaluated, slice J)
```
Example, `sample_cap = 50`: Mathematics with `n = 8` topics gives `q = 6` and `r = 2` (8 × 6 + 2 = 50); English with `n = 3` gives `q = 16` and `r = 2` (3 × 16 + 2 = 50). A subject with **more topics than `sample_cap`** is refused at approval (`SUBJECT_TOPICS_EXCEED_SAMPLE`): some topic would have a quota of 0. A subject with no topics is refused too. A subject's topics are counted from `curriculum_nodes`: every descendant of type `topic`, at any depth; learning indicators are never counted. Which topics are *required* for a level is decided with slice I and J, so this slice only guards that the sample can cover the subject.

**The dry run** (`league_policy_dry_run(version)`) lists every problem approval would find (all at once, each with a code), the quota table above for every subject, the weights sum, the version it would supersede, the fingerprint it would get, and whether the caller may approve. It writes nothing: no row, no event, no audit entry.

**Approval, in order** (`league_policy_approve`):
1. The caller is an administrator and **not** the one who drafted the version, **nor anyone who edited it** (`LG_SELF_APPROVAL`). Two administrators are therefore always involved. (OD-18, confirmed by the owner 2026-12-05.)
2. The version is still a DRAFT and the policy is not retired.
3. Shape and content problems: none (`LG_POLICY_INVALID` names them).
4. The effective date is **today or later (UTC)** and **after the effective date of every version of this policy already approved**, so a result computed under an earlier version is never silently re-read under a later one.
5. The version becomes APPROVED with the approver, the time, an optional note and a **fingerprint**:
```
content_hash = sha256( parameters as canonical jsonb text  ||  '|'  ||  effective_from )          (64 hexadecimal characters; a stored result will cite it, slice L)
```
Every step writes an event (`scoring_policy_events`, append-only) and an audit entry (`league.policy_create`, `_draft`, `_revise`, `_approve`, `_reject`, `_retire`). Rejection needs a reason of at least 3 characters; the drafter may withdraw their own draft by rejecting it. Only one draft of a policy may be open at a time.

**Which version applies on a day.** The approved version with the **latest `effective_from` on or before the day**, unless the policy has been **retired** from a day on or before it (`league_policy_retire`, a date not in the past, with a reason, once; no version is deleted). Any member of the market may read the applying version (`league_policy_active`) and the approved versions (`league_policy_list`), because anyone contesting a ranking must be able to see the rule; only administrators see drafts, rejected versions, who acted and the notes.

**Tables** (private schema `quizbox_league`; no browser role can read them; written only by the functions above):

| Table | Holds | Key constraints |
|---|---|---|
| `scoring_policies` | `market_id`, `code` (lower case, 2 to 40 characters), `name`, `created_by`, `retired_on`, `retired_by` | unique `(market_id, code)`; never deleted; only `retired_on` can be set, once |
| `scoring_policy_versions` | `policy_id`, `version_no`, `status`, `parameters` (jsonb), `effective_from`, `drafted_by`, `contributors` (everyone who drafted or edited), `decided_by`, `decided_at`, `decision_note`, `content_hash` | unique `(policy_id, version_no)`; one DRAFT per policy; `scoring_policy_versions_decided` ties each status to its decision fields; a decided row cannot change or be deleted |
| `scoring_policy_events` | `seq`, `policy_id`, `version_id`, `event` (CREATED, DRAFTED, EDITED, APPROVED, REJECTED, RETIRED), `actor_user_id`, `note`, `details`, `at` | append-only |

**Limits, stated plainly.** Tested on isolated PostgreSQL with stand-in `curriculum_nodes`, `academic_levels` and `profiles`; the real curriculum tree (its depth, node types and the topics that are required per level) was not exercised. Nothing reads a policy yet, so no figure changes when one is approved. See OD-23 in section 13 for the defaults taken.

### 11.2C Which evidence counts (BUILT, slice I, flag `flags.league_scoring_eligibility`)

The rule that decides whether a ledger row may count toward a ranking lives in **one** function, `quizbox_league.eligibility_rows(parameters, market, period, learner)`. It returns every ledger row in scope with the **first reason that stops it**, or none when it counts. It reads the evidence and the policy; it **writes nothing** and scores nobody. Slice J (the counted sample) reads it; it does not repeat the rule. The owner decided the defaults on 2026-12-05: **OD-07** only controlled assessments (assignments), and mock exams and sponsor competitions also count; **OD-15** the first answer only; **OD-16** independent only, with a cut-off date for older evidence. The remaining defaults are OD-24 (section 13).

**Four more parameters of a policy version** (added through the extension hooks left by slice H; schema version stays 1; a version stored without them means the defaults):

| Parameter | Meaning | Default | Refused when |
|---|---|---|---|
| `counted_evidence` | the list of `{source, quality}` pairs that may count; source is one of PRACTICE, ASSIGNMENT, CHALLENGE, SPONSOR, INTERSCHOOL, MOCK, quality one of CONTROLLED, SELF_PACED, COMPETITION | ASSIGNMENT/CONTROLLED, MOCK/SELF_PACED, SPONSOR/COMPETITION | not a list, empty, an item with other keys or values (quality UNKNOWN can never count), a repeated pair |
| `unknown_independence_before` | a date (UTC): evidence whose independence is `UNKNOWN` counts only if it happened **strictly before** it | none (UNKNOWN never counts) | not a real calendar date written `YYYY-MM-DD` |
| `accepted_enrolment_verification` | which enrolment verifications may count: VERIFIED, SELF_DECLARED, RECONSTRUCTED | VERIFIED | not a list, empty, an unknown value, a repeat |
| `repeat_rule` | how repeated questions are credited | FIRST_ELIGIBLE (the only value) | anything else |

**The reasons, in the order they are checked.** A row gets the first reason that applies; a row with none counts, unless it is a repeat.

| # | Reason | A row is stopped when | Default effect |
|---|---|---|---|
| 1 | `INTEGRITY_BLOCKED` | its latest status event (section 8) says `FLAGGED` or `EXCLUDED`, or eligibility `INELIGIBLE` | a row nobody reviewed (`UNREVIEWED`, `PENDING`) is **not** blocked (OD-24); a later `CLEAR` or `ELIGIBLE` event lifts the block |
| 2 | `SOURCE_NOT_COUNTED` | its (source, quality) pair is not in `counted_evidence` | practice, challenges and inter-school do not count; a mock exam counts only as SELF_PACED, an assignment only as CONTROLLED |
| 3 | `ASSISTED_EVIDENCE` | independence is `ASSISTED` | never counts, whatever the policy says |
| 4 | `INDEPENDENCE_UNKNOWN` | independence is `UNKNOWN` and the answer is not dated before `unknown_independence_before` | `INDEPENDENT` always passes |
| 5 | `ENROLMENT_NOT_ACCEPTED` | the enrolment snapshot copied on the answer (section 4.1) has a verification not in `accepted_enrolment_verification` | only VERIFIED counts |
| 6 | `LEVEL_NOT_IN_POLICY` | the snapshot's level is not in the policy's `level_codes` | |
| 7 | `NO_QUESTION_FAMILY` | the answer has no question in the bank (section 9), so it cannot be told apart from a repeat | |
| 8 | `REPEAT_IN_FAMILY` | it passed 1 to 7 but is not the first of its family (below) | |

**Repeats (OD-15).** Among the rows that passed 1 to 7, one learner's answers to one question family count **once**:

```
rank = row_number() over ( partition by learner, family_key
                           order by (outcome = 'UNANSWERED'), occurred_at, ledger_id )
counted  =  passed reasons 1 to 7  and  rank = 1
```

So the first **answered** row counts; an `UNANSWERED` row counts only when the learner never answered that family, and it then still carries its 0 marks into the denominator (OD-17). A row that cannot count (flagged, practice, assisted, other level) never uses up the family: the next eligible answer counts. The repeat is judged inside the market and the period asked for: with a period, a family counts once per period; with no period, once overall.

**Scope.** Only rows whose enrolment snapshot is in the policy's market (and the period asked for) are in scope. A row written when the learner had no enrolment has no market and no period, so it is outside every policy (the ledger summary counts such rows).

**Who can read it.** `league_eligibility_for(learner, period, code, date)` shows what counts for a learner under the policy that applies on the date: the learner, an administrator, or a guardian with consent (anyone else, or no policy in force, gets null). `league_eligibility_preview(version, learner, period)` (administrators) does the same for **any** version, a draft included, so a change is seen on a real learner before it is approved. `league_eligibility_report(version, period)` (administrators) gives counts only: rows, counted rows, learners, rows per reason and per source.

**Limits, stated plainly.** With the defaults **no answer counts today**: every row the adapters wrote so far has independence `UNKNOWN` (section 5.5), and the default has no cut-off date. That is the honest result of OD-16; a policy that sets `unknown_independence_before` counts older evidence, and independence recorded from now on counts without it. The family rule is the question bank's duplicate groups (section 9), nothing semantic. Tested on isolated PostgreSQL with stand-in tables; the real question bank, real enrolments and real evidence were not exercised. How many counted answers a learner has per subject and topic (the quota) is slice J.

### 11.2D The counted sample, subject mastery and QMI (BUILT, slice J, flag `flags.league_scoring_mastery`)

Four functions read the evidence through the rule of 11.2C and the policy of 11.2B and work out, **on request and storing nothing**, what a learner's counted sample is and what it gives. `league_mastery_for(learner, period, code, date)` (the learner, an administrator or a guardian with consent; anyone else, or no policy in force, gets null), `league_mastery_preview(version, learner, period)` (administrators; any version, a draft included, with what approval would still refuse), `league_mastery_blueprint(version)` (administrators) and `league_mastery_report(version, period)` (administrators; counts only). The formula is `PHASE_03_SCOPE.md` 5A; the defaults I took are OD-25.

**1. The blueprint (OD-19, the system generates it).** A required subject's topics are the nodes of type topic below it, at any depth (the rule of 11.2B); a topic belongs to the **nearest** required subject above it, and a ledger row belongs to the **nearest topic at or above its curriculum node**. With `n` topics and a sample of `c = sample_cap`:

```
q = ⌊ c ÷ n ⌋        r = c − n × q        the r topics with the MOST available questions in the bank get  q + 1,  the others  q        (ties: the lower topic id)
available questions of a topic = distinct families of questions that are active and approved or validated
```

The quota depends on the bank, **never on the learner**: every learner of a subject faces the same blueprint. `league_mastery_blueprint` shows each topic's quota and bank, how much of the sample the bank could ever fill (`reachable_coverage_pct`) and whether that reaches the threshold: **a subject whose bank cannot fill a topic's quota can never be official**, and the owner should know before ranking anyone on it.

**2. The sample.** Per topic, the **most recent** rows that count (11.2C: first answer of a family, unanswered rows graded 0) up to the topic's quota. A counted row that is older than the quota allows is `OVER_QUOTA`; a row whose node is missing, outside the required subjects or above topic level is `NOT_IN_A_REQUIRED_TOPIC` and never in a sample. Both are counted in the answer (`evidence`), so nothing is dropped silently.

**3. Accuracy and coverage, always together.**

```
A = Σ marks awarded ÷ Σ marks available over the sample × 100          at score_decimals, half away from zero; empty when nothing is available
V = counted in the sample ÷ Σ of the topic quotas × 100
subject mastery = A  when  V ≥ coverage_threshold_pct  (status OFFICIAL);  otherwise status PROVISIONAL and mastery is empty
```

A provisional subject still shows its accuracy, the questions counted out of the required number and the topics covered out of all, for example "75 over 4 of 8 questions, 3 of 4 topics" (12.6E). It is **never** multiplied by its coverage, and **missing evidence is never a zero**.

**4. QMI.**

```
QMI = Σ over required subjects of ( weight_s × mastery_s ) ÷ 100          weights are percentages; mastery_s is the figure as shown (already rounded); the result is rounded at score_decimals
```

QMI is `OFFICIAL` only when **every** required subject is official **and** the weights add to 100 (a draft that does not shows `weights_sum`); otherwise `PROVISIONAL`, its value is empty and `missing_subjects` names the subjects that are not official. Using the rounded subject figures means a reader can reproduce the QMI from the numbers on the page: with weights 5 and 95, subject masteries 0 and 62.5 shown at no decimals as 0 and 63, the QMI is 0.95 × 63 = 59.85, shown as **60** (using 62.5 unrounded it would be 59.375, shown as 59); the test pins this.

**5. Time, for the ranking keys of slice L; never part of a score.** For each row of the sample the stored raw gap (11.6) is clamped **again** to the policy's `time_floor_seconds` and `time_cap_seconds`, so the time is a function of the evidence and the policy and a later approved policy can re-read old rows. Per subject: `timed_answers`, `total_seconds`, `mean_seconds` (total ÷ timed) and `completed_at` (the latest row of the sample); for QMI: the sum of the subjects' total seconds and the latest `completed_at`, the latter only when it is official. Answers with no time (unanswered, challenge answers) are left out of the figures and disclosed through `timed_answers`. Two learners with the same answers and different times have the same score.

**Fixture of the plan (5A.5), reproduced by the test** with `sample_cap` 50 over ten topics (quota 5 each): X and Y each have 41 marks of 50, A = **82.00**, V = 100%, official, with 1900 and 1550 seconds (38 and 31 s a question); Z has 30 counted answers over 6 topics, 28 marks of 30: accuracy **93.33**, V = **60%**, `PROVISIONAL`, "30 of 50 questions, 6 of 10 topics", no mastery. The order of X and Y (Y first, on time) is the ranking key of slice L.

**Who can read it, and the limits.** Same access as 11.2C. Tested on isolated PostgreSQL with stand-in `curriculum_nodes` and `questions`: the real curriculum tree, the real bank and real evidence were not exercised (R-33). The quota reads the bank at the time of evaluation, so a bank change can move a remainder: stored results (slice L) will record the blueprint they used. With the defaults of 11.2C no answer counts today, so **no learner has a mastery or a QMI yet**. Nested required subjects (one inside another) use the nearest, so the number of topics can differ from the count slice H guards at approval (it only ever counts more, which is the safe side).

### 11.2E The practice, competition, coverage and growth indices (BUILT, slice K, flag `flags.league_scoring_indices`)

Four functions work out, **on request and storing nothing**, the four indices of a learner in a period and the growth between two periods. `league_indices_for(learner, period, code, date)` and `league_growth_for(learner, baseline, current, code, date)` (the learner, an administrator or a guardian with consent; anyone else, an unknown period or no policy in force gets null), and `league_indices_preview(version, learner, period)` and `league_growth_preview(version, learner, baseline, current)` (administrators; any version, a draft included, with what approval would still refuse). Every index is reported **on its own and is never merged into another** (plan 8, QMI is the default academic measure).

**1. Two more parameters of a scoring policy** (through the hooks slice H left open, so the other parameters and their checks are exactly as slice I made them; a version written before this slice takes the defaults):

| Parameter | Default | Meaning |
|---|---|---|
| `practice_evidence` | `PRACTICE` with `SELF_PACED` | the answers QPI reads |
| `competition_evidence` | `SPONSOR`, `CHALLENGE` and `INTERSCHOOL`, each with `COMPETITION` | the answers QCI reads |

Each is a non-empty list of distinct `{source, quality}` pairs, checked like `counted_evidence` (problem codes `PRACTICE_EVIDENCE_NOT_A_LIST`, `_EMPTY`, `_ITEM`, `_DUPLICATE` and the same four for `COMPETITION_EVIDENCE`); quality `UNKNOWN` can never be listed.

**2. The indices.**

| Index | What it says | Evidence it reads | Formula |
|---|---|---|---|
| QMI | academic mastery (11.2D) | `counted_evidence` | `Σ weight × subject mastery ÷ 100` |
| QPI | mastery shown in practice | `practice_evidence` | the same formula, blueprint, coverage threshold and first-answer rule, over that evidence. **A practice index, never an academic ranking measure** |
| QCI | mastery shown in competitions | `competition_evidence` | the same, over that evidence |
| QCOI | how much of the curriculum was genuinely assessed | the QMI evidence | `Σ weight × V ÷ 100`, with `V` the coverage of each required subject (11.2D) |
| QGI | growth between two periods | the QMI of each period | `QMI(current) − QMI(baseline)` |

**3. The streams are independent.** The repeat rule of 11.2C is applied only among the rows that passed the source filter of that stream, so a practice answer to a question never stops the same question from counting in an assignment, and the reverse. With the defaults a sponsor answer is listed for QMI and for QCI and reaches both, a challenge or inter-school answer reaches QCI only, a practice answer QPI only, and an assisted answer reaches none. A policy may list other pairs: the test shows QPI reading assignments and QCI reading practice.

**4. QCOI.** Coverage is counted questions against the topic quotas (11.2D), never exposure, and correctness does not matter: all-wrong answers give the same QCOI as all-right ones. It is `OFFICIAL` when the weights add to 100 and every required subject has questions in its blueprint, and otherwise `PROVISIONAL` with no value. It is rounded at `score_decimals`, half away from zero: Mathematics 5 of 8 is 62.5, weighted 60 gives 37.5, shown as 38 at no decimals. A learner with no evidence has QCOI 0, which is true of their breadth.

**5. QGI (growth).**

```
QGI (percentage points) = QMI(current period) − QMI(baseline period)          the two QMIs as shown (already rounded), under ONE policy version
```

Checked in this order, and refused rather than estimated:

| Order | Condition | Status and reason |
|---|---|---|
| 1 | the two periods are the same | `REFUSED`, `SAME_PERIOD` |
| 2 | the baseline does not start before the current period | `REFUSED`, `BASELINE_NOT_FIRST` |
| 3 | the counted answers of either period were given at more than one level, or at a different level from the other period | `REFUSED`, `LEVEL_NOT_COMPARABLE` |
| 4 | the baseline QMI is not official | `PROVISIONAL`, `BASELINE_NOT_OFFICIAL` |
| 5 | the current QMI is not official | `PROVISIONAL`, `CURRENT_NOT_OFFICIAL` |
| none | | `OFFICIAL`, with the value, the unit `percentage points` and both QMIs and levels |

There is no way yet to link one grade's scale to another (plan 8.5), so a change of level is never compared. Using the QMIs as shown means a reader can reproduce the growth from the numbers on the page: with no decimals, 87.5 shows as 88 and 100 as 100, growth **12**, not 12.5. *Fixture of the plan, reproduced by the test:* a learner with 26 right of 50 in the first period and 38 of 50 in the second, at one level, has QMI 52 then 76: growth **+24**; the reverse is −24.

**6. A fingerprint of the inputs.** `index_fingerprint` is a hash of exactly what an index rests on: the sample rows (ledger id, marks awarded, marks available, clamped seconds), the quota of every required topic and the decimals. Evidence of another stream, another period or another learner does not change it; QCOI has the same fingerprint as QMI because it reads the same evidence. Slice L stores it beside each result.

**Who can read it, and the limits.** Same access as 11.2C and 11.2D. Tested on isolated PostgreSQL with stand-in tables; the real curriculum, the real bank and real evidence were not exercised (R-33, R-34). QPI and QCI inherit every limit of 11.2D, including that the quota follows the bank at the time of evaluation. The two evidence lists are policy parameters and the owner's judgement, not something the data can settle (OD-26). With the defaults of 11.2C no assignment answer counts today, so no learner has a QMI or a growth yet; QPI and QCI do not depend on that cut-off but still need independence recorded as `INDEPENDENT`.

### 11.2F Stored results, revisions and the ranking keys (BUILT, slice L, flag `flags.league_scoring_results`)

Four functions for **administrators only** work out the indices of a period under an approved policy version and keep what they find. `league_results_compute(version, period, baseline, learner, reason)` works out QMI, QPI, QCI and QCOI of every learner with evidence in the period (or of one learner), or QGI between a baseline period and the period, and stores what changed; `league_results_read(version, period, learner, index, baseline, history)` returns the latest revision of each result, or every revision; `league_results_order(version, period, index, baseline)` returns the stored official results in ranking order; `league_results_verify(version, period, baseline, learner)` recomputes the latest results and says whether they come out the same, writing nothing. Nothing here is shown to a learner, ranked across a cohort or published: that is Phase 05.

**1. The table** `quizbox_league.index_results` is private (no browser role can touch it, row-level security on) and append-only:

| Column | Meaning |
|---|---|
| `policy_version_id`, `content_hash` | the **approved** version the result was worked out under, and its hash (plan 8.6: a scoring policy identifier in every finalised record) |
| `index_code` | QMI, QPI, QCI, QCOI or QGI |
| `market_id`, `learner_user_id`, `period_id`, `baseline_period_id` | whose result, in which period; the baseline period only for QGI |
| `revision_no`, `reason` | 1, 2, 3 and so on; the reason is empty for revision 1 and required afterwards |
| `status`, `value` | `OFFICIAL` with a value, or `PROVISIONAL` with none; QGI is stored only when `OFFICIAL` |
| `total_seconds`, `completed_at` | the ranking keys below (empty for QCOI and QGI) |
| `document` | the whole explanation of the result as the live function gave it |
| `input_fingerprint` | the hash of the inputs (11.2E point 6); for QGI the two QMI fingerprints together |
| `computed_by`, `computed_at` | who worked it out and when |

The database refuses a growth without a baseline, a baseline on any other index, an official result without a value, a first revision with a reason, a later revision without one, a repeated revision number and an unknown version.

**2. The rules.**

1. Only an **approved** policy version can produce a stored result (`LG_POLICY_NOT_APPROVED`), and a result is of one version: the same learner under a later version has results of its own, starting again at revision 1.
2. A row is **never changed or deleted** (`LG_RESULT_IMMUTABLE`, even for the owner of the database; the one exception is the cascade when the learner's account is removed). A correction is a **new revision**.
3. Working a period out again with the same inputs stores nothing: a new revision is stored only when the input fingerprint, the status or the value differs, and each index is judged on its own (a practice answer revises QPI and leaves QMI alone). A new revision needs a `reason` (`LG_REASON_REQUIRED`) and the whole call is refused without it, so nothing is half stored.
4. A refused or provisional growth is **not stored**; the compute call counts it (`not_stored`).
5. Every compute call writes one audit entry with counts only and no learner.
6. `verify` is the reprocessing test: it recomputes the latest result of each learner from the evidence and the version and reports `checked`, `same`, `differ` and up to fifty differences, each with `value_same` and `inputs_same`. A result also differs if its stored policy hash is not the version's, or if a figure was altered behind the table's back.

**3. The ranking keys (decision 5A.5, plan 8.5).** `league_results_order` takes the latest revision of each learner whose result is `OFFICIAL` and orders by

```
(1) value, higher first     (2) total counted time in seconds, lower first     (3) the date the counted set was completed, earlier first     (4) equal on all three: a SHARED rank (rank() leaves the next place free)
```

The same blueprint for everyone means the same number of counted questions, so the total time orders exactly as the mean time does. Time never changes a score: it only separates equal scores. QCOI and QGI carry no time and tie on value alone. The tests show learners of equal value ordered by time (160 s before 240 s), by completion date when time is equal, equal on all three sharing rank 1 with the next learner at 3, a provisional learner left out, and a corrected learner moving up on the latest revision only. The accommodation flag of 5.2 point 3, which removes time for a learner who needs more of it, is **not built**: until it is, an ordering by time must not be published for such a learner (R-30).

**Who can read it, and the limits.** Administrators only (a learner, guardian or school sees nothing here). Tested on isolated PostgreSQL with stand-in tables. Computing a whole market is a loop over its learners and its cost on real data is unmeasured (R-35). A result keeps the quota it was worked out with: if the question bank changes later, the next compute finds a different fingerprint and stores a new revision with a reason, and `verify` shows which results are out of date. Defaults taken: OD-27.

### 11.2G The scoring dry run and the methodology page (BUILT, slice M, flag `flags.league_scoring_review`)

One function for **administrators only**, `league_scoring_dry_run(version, period, baseline, limit)`, says what working a period out **would** do, as counts only, and writes nothing. A page at `/admin/league/scoring` shows it beside the methodology of the chosen policy version in plain words.

**1. What it returns.** For any version (a draft included) and a period: the number of learners with evidence and how many were looked at; for QMI, QPI, QCI and QCOI the number of learners who are `OFFICIAL` and `PROVISIONAL`, the counted answers, the eligible and not eligible evidence rows, which required subject holds learners back (a count per subject), and how many counted answers have **no stored time** (the limit of R-35: such an answer counts as zero seconds in the tie-break); with a baseline period instead, QGI counts by status and by reason (`SAME_PERIOD`, `BASELINE_NOT_FIRST`, `LEVEL_NOT_COMPARABLE`, `BASELINE_NOT_OFFICIAL`, `CURRENT_NOT_OFFICIAL`); what storing would do (`new`, `revised`, `unchanged`, `not_stored` and whether a reason would be needed), or `VERSION_NOT_APPROVED` for a version that is not approved; the blueprint of each subject and whether the question bank can fill it; and what the content check still finds before approval.

**2. The rules.**

1. **It writes nothing**, not even an audit row. The function is declared `STABLE`, so the database itself refuses any write, and a test compares the count of every table it could touch before and after.
2. **Counts only.** No learner id, no learner's value, time or date is returned, so it can be shown to an administrator who must not see individual results. A test searches the whole answer for every learner id in the database.
3. **It predicts what storing does.** It uses the same index documents and input fingerprints as `league_results_compute`, and tests compare the two: the counts of new, unchanged and revised results equal what the compute call then inserts and leaves alone, and the need for a reason matches the refusal `LG_REASON_REQUIRED`.
4. `limit` looks at a fixed sample of learners, ordered by a hash of the learner id (the same sample every time), to keep a first look cheap. The answer says how many learners there are, how many were looked at, and that the counts are a sample. Without a limit it works on every learner, and the cost on a whole market is **unmeasured** (R-35): use a limit on Preview first.
5. A version with parameters of the wrong shape returns its problems and counts nothing.

**3. The methodology page** is a pure text generator (`lib/league/methodology.ts`) that turns the parameters of one policy version into sentences: what the League measures, which answers count, the sample and blueprint with each required subject, how mastery is worked out, the other indices, time and ties, records and corrections, and what is not settled. Its default values are the same object the database uses for a setting a policy leaves out, and a test compares the two, so the words cannot drift from the numbers. It names the policy version and its content hash, so a printed page can be matched to a stored result. It is for administrators; showing it to learners, teachers and parents is Phase 05 (OD-28).

**Who can read it, and the limits.** Administrators only. Tested on isolated PostgreSQL with stand-in tables and with component tests; the page was not looked at in a browser. A dry run is only as good as the evidence and the question bank on the day it is run.
### 11.2H The curriculum drill-down (BUILT, Phase 04 slice N, flag `flags.league_curriculum_drilldown`)

Two functions for **administrators only**. `league_curriculum_drilldown(version, learner, period, node, limit)` opens the curriculum for one learner and one period **one level at a time**: with no node it lists the required subjects, with a node it lists that node's children (strand, sub-strand, topic, subtopic, content standard, learning indicator, whatever the real tree holds), each with its figures. `league_curriculum_shape(version, period)` says, as counts only, what the curriculum below the required subjects looks like. Neither writes anything. Nothing is shown to a learner, teacher or parent, and no page exists yet.

**1. What a level returns.** For the node asked for: its path from the subject, its **total** (the node and everything below it), its **own** figures (the answers placed on the node itself), its **children** each with a total and whether they have children, `reconciles`, and, when a node is given, the **answers behind it** (up to `limit`, oldest first: outcome, date, marks, whether it counted and why not, its place in the sample, and whether it is shared). The figures of a set of answers are: answers, eligible answers, eligible marks awarded and available, eligible accuracy, answers in the sample and their marks and accuracy.

**2. The rules.**

1. **Every answer sits on one node and counts there once**, the node of its question. A node's total is the answers on the node and on every node below it, so a node always equals its own answers plus its children (`reconciles`; a test walks every node of a tree and checks it). Answers on no required subject, or on a node outside the tree, are reported as the **unplaced** answers of the top level and never hidden.
2. **A subject's in-sample figures are exactly the subject mastery of slice J** (a test compares them with `league_mastery_preview`). The drill-down adds no new formula and changes no score.
3. **Two figures sit side by side**: the answers of the **sample** that makes the QMI, and **everything eligible**. An answer beyond a topic's quota is eligible but not in the sample, and the drill-down shows both.
4. **No evidence is not zero.** A node with no marks available has a **null accuracy** and 0 answers. A wrong answer is evidence: 0 of 1 is an accuracy of 0.
5. **Shared questions (OD-30).** `quizbox_league.question_indicator_links` lists further indicators a question also evidences. A linked answer is **listed** under each linked indicator marked `shared`, and adds **nothing** to any total, so marks are never counted twice. The table is empty and nothing writes to it yet.
6. A node inside another required subject belongs to the nearer subject, as in slice J.
7. A node that is not below a required subject of the version is refused (`LG_NODE_NOT_IN_POLICY`), never shown empty. A version of the wrong shape returns its problems.

**3. The shape report** counts the nodes below the required subjects by type and by subject, how many have bank questions (active, approved or validated) and how many have evidence. It names no learner. It exists to measure the real curriculum on Preview **before** any threshold for "enough evidence" is decided (risk R-38).

**Who can read it, and the limits.** Administrators only. Tested on isolated PostgreSQL with stand-in tables: the real tree, bank and evidence were **not** exercised, and no page was built or looked at in a browser. No state such as insufficient, developing or verified is given yet: that is slice O and needs the owner's answer on OD-29.

### 11.2I Evidence sufficiency and coverage (BUILT, Phase 04 slice O, flag `flags.league_curriculum_sufficiency`)

Three functions for **administrators only**. `league_curriculum_sufficiency(version, learner, period, node, on)` opens the curriculum one level at a time like the drill-down (section 11.2H) and gives every node a **state** and the **coverage** of the learning indicators below it. `league_curriculum_thresholds_set(market, parameters, effective_from, reason)` appends a new version of the thresholds that define the states, and `league_curriculum_thresholds_get(market, on)` reads the version in force. Reading writes nothing; only the setter writes (one row and one audit entry). Nothing is shown to a learner, teacher or parent, and no page exists yet.

**1. The evidence.** A node's evidence is the **eligible answers** (slice I: the first answer of a question family, no assisted answer, inside the period and the policy's levels) on the node and on **every node below it**. It is **not** limited to the QMI sample: an answer over a topic's quota still counts here, because the question asked is "has this learner shown enough", not "which answers make the score". Four figures describe it: distinct questions, distinct days (UTC), marks awarded over marks available (the accuracy), and the share of the answers marked independent.

**2. The state** is one of three words, decided by the thresholds in force:

```
INSUFFICIENT_EVIDENCE   questions < min_distinct_questions   or   days < min_distinct_days   or   marks available = 0
VERIFIED                otherwise, accuracy >= verified_accuracy_pct   and   independent share >= independent_share_pct
DEVELOPING              otherwise
```

So **one correct answer never verifies** (the minimum number of questions cannot be set below 2), a node nobody has answered is `INSUFFICIENT_EVIDENCE` with **no accuracy**, never zero, and many correct answers on a single day are not enough while `min_distinct_days` is 2.

**3. The thresholds (OD-29, proposed).** `min_distinct_questions` 3, `min_distinct_days` 2, `verified_accuracy_pct` 80, `independent_share_pct` 0 (not required), and `deficiency_accuracy_pct` 50 (stored now, used by slice P: a node is not called deficient by slice O). They are **the owner's numbers**: a new version is appended with a reason of at least ten characters and a date it applies from, never edited. A version stores every parameter (the defaults merged in), so a later change of the defaults moves nothing. The version applies in its market from its date; with none, the defaults apply and the answer says `DEFAULTS`. A version cannot be dated earlier than the latest one. The table refuses update, delete and truncate. The thresholds live **apart from the scoring policy**, so no scoring fingerprint and no stored result can change when they are.

**4. Coverage.** For a node: how many learning indicators are at or below it (`indicators`), and how many of them are `VERIFIED`, `DEVELOPING` or without enough evidence, each indicator judged on its **own** evidence. A node with no indicator below it says 0 indicators and still has its own state. A node that is itself an indicator reports itself. A question also mapped to another indicator (OD-30) adds nothing to that indicator.

**5. What it can and cannot say.** A topic can be `VERIFIED` while one of its indicators is not (the example in 12.6I): coverage is what shows it. A state says how much evidence there is, not why a learner is weak; **no deficiency and no recommendation is given here** (slice P).

**Who can read it, and the limits.** Administrators only. Tested on isolated PostgreSQL with stand-in tables: the real curriculum, bank and evidence were **not** exercised, the numbers are proposals, and no page was built or looked at in a browser.

### 11.2J Deficiency detection and recommendations (BUILT, Phase 04 slice P, flag `flags.league_curriculum_deficiency`)

Two functions for **administrators only**, both read-only. `league_curriculum_deficiencies(version, learner, period, node_type, on, limit)` lists, for one learner, which nodes of one level are **deficiencies**, which are **gaps in evidence**, and what practice each deficiency points to. `league_curriculum_deficiency_counts(version, period, node_type, on, limit)` is the **counts-only** view over the learners of a period: for each node, how many learners show a deficiency or a gap, and whether the question bank can serve it. The counts view names no learner and returns no learner's figure. Neither call writes anything, not even an audit entry. Nothing is assigned, sent or shown to a learner, teacher or parent, and no page exists yet.

**1. The state is slice O's.** The same evidence, the same thresholds, the same dated version (section 11.2I). Nothing here changes a state or a threshold.

**2. A deficiency needs enough evidence.** A node is a **DEFICIENCY** only when its state is `DEVELOPING` (the minimum questions and days are met) and its accuracy is **below** `deficiency_accuracy_pct` (proposed 50; a node exactly at it is not one). A node whose state is `INSUFFICIENT_EVIDENCE` is a **GAP** (a gap in evidence) and is never called a deficiency, however poor its few answers; a node nobody has answered is a gap. Every other node is `OK` (verified, or developing at or above the line). The word "deficiency" describes the evidence on a node, not the learner.

**3. The level.** The caller chooses a node type (`topic` by default; `learning_indicator` and the others are accepted). Each node is judged on its own evidence including everything below it, so a deficiency on an indicator also counts on its topic.

**4. A recommendation is a fixed object, never free text.** For a deficiency: the action `PRACTISE_NODE`, the node, how many **active, approved or validated** bank questions sit at or below it (`bank_questions`) and how many of them this learner has no answer for (`unseen_questions`). A node with no such question is **not recommended** (`recommendable` false, reason `NO_QUESTIONS_IN_BANK`) and is counted in `deficiencies_without_bank`. Nothing is generated and no wording about the child is produced (risk R-39).

**5. The counts view and its sample.** `limit` takes a fixed sample of learners, ordered by a hash of the learner id, so the same learners are looked at every time; with no limit every learner with evidence in the period is looked at. The answer says how many learners exist and how many were looked at. The per-learner call caps its two lists at `limit` (at most 500) and says when a list was cut short.

**Who can read it, and the limits.** Administrators only. Tested on isolated PostgreSQL with stand-in tables: the real curriculum, bank and evidence were **not** exercised, the numbers are proposals (OD-29), the cost over a whole market is **not measured** (use `limit` on Preview first), and no page was built or looked at in a browser.

### 11.2K Assignment-aware remediation (BUILT, Phase 04 slice Q)

A case is scoped to a learner, node, period and scoring policy version. An administrator calls league_curriculum_remediation_refresh(version, period, learner, node, on). The database derives the next status. The caller never supplies a status or score.

1. **OPEN** requires a sufficient finding below the deficiency threshold on eligible evidence under the node. The case records the threshold version and the latest included evidence time.
2. **ASSIGNED** requires a published assignment on the exact remediation node and an active target for this learner. Publication must be after the finding's evidence boundary and within the period. A refresh can append one transition and handles an existing qualifying assignment first.
3. **IMPROVING** requires sufficient new eligible evidence under the case's policy and opening thresholds. Accuracy must exceed the opening finding while the node is still DEVELOPING.
4. **RESOLVED** requires fresh eligible evidence that meets the VERIFIED rule. The resolution records the latest included evidence time.
5. **REOPENED** requires a renewed deficiency supported by eligible evidence strictly after resolution. The latest finding supplies the next cycle's evidence boundary and baseline accuracy.

The private curriculum_remediation_events history stores the event ID, policy version, academic period, learner and node, status, threshold snapshot, evidence-through timestamp, accuracy when evidence determines the status, assignment ID when assigned, and recording time. Triggers prevent edits, direct deletes and truncation. Removing the learner profile cascades to their history. The refresh serializes requests for a case and skips repeated states. The counts-only reader returns one current status per case with zeros for empty statuses and omits identities.

### 11.2L Administrator curriculum evidence console (BUILT, Phase 04 console slice)

The route `/admin/league/curriculum` is a read-only presentation of the existing Phase 04 readers. It is available only to platform staff after the separate `flags.league_curriculum_console` switch is enabled and its deficiency/remediation prerequisites are on. The page selects a market, approved policy version, reporting period, curriculum level, threshold date and a bounded learner sample, then calls `league_curriculum_deficiency_counts`. A separate server action calls the existing drill-down and sufficiency readers for one UUID learner and renders node totals, evidence state and attached ledger rows. No score, threshold, assignment or remediation status is computed or written in the browser.

### 11.2M Ranking contract and tie semantics (BUILT, Phase 05 slice R)

`league_results_ranking_contract(version, period, index, baseline)` is an administrator-only, stable reader behind `flags.league_ranking_contract` and the stored-results flag. It returns the machine-readable contract without returning learners or recomputing results: values use two decimal places; order is value descending, total counted seconds ascending, then completion date ascending; exact ties receive a shared rank and the next rank skips the tied row count. Time remains an administrator preview tie-break only. Public publication is explicitly `NOT_PUBLISHED`, and the accommodation guard remains refused until OD-13 is resolved.

### 11.2N Eligible individual ranking preview (BUILT, Phase 05 slice S)

`league_results_eligible_preview(version, period, index, level, limit)` is an administrator-only, counts-first reader behind `flags.league_eligible_ranking_preview`, the ranking-contract flag and stored-results flag. It selects the latest OFFICIAL stored revision, joins a VERIFIED enrolment overlapping the reporting period, filters the period's market and requested academic level, applies the R tie order and caps the returned rows at 100. It returns learner IDs only with `display_identity=ADMIN_ONLY_ID` and `publication=NOT_PUBLISHED`; it never exposes names, schools, recomputes results or writes. The current result table stores aggregate indices, so subject-level ranking is refused until a subject result contract exists.

Only the new history is written. The publisher, scoring rules and evidence remain unchanged. The case's follow-up evidence is limited to its reporting period. No scheduler runs the refresh.

### 11.2O The learner trophy cabinet (BUILT, Phase 10 slice A, flag `flags.league_trophy_cabinet_v1`)

`league_trophy_cabinet(learner, limit)` returns the learner's own awards from the Phase 07 registry, newest first, with per-state counts. It is `STABLE`, writes nothing and adds no audit entry. Readers: the learner, an administrator, or a guardian with a consented `can_view_progress` link (`sees_all`); anyone else gets `authorized: false` and no trophies. The state of each award is one rule: `REVOKED` or `SUPERSEDED` as recorded; otherwise `ACTIVE` if its award period has not ended (or it has no period); otherwise `ARCHIVED`. Worked example from the test: a learner holds four awards, a diamond badge in the current period (ACTIVE), a bronze badge in a period that ended (ARCHIVED), one revoked and one superseded, so the counts are total 4, active 1, archived 1, revoked 1, superseded 1. The revocation reason is not returned. No formula, score or rank is computed here; the sample records of section 12 are unchanged. The screens that show it, `/student/trophies` and `/parent/trophies`, only arrange these results by state; they work out no rank, state or permission themselves.

### 11.2P The academic passport, first part (BUILT, Phase 10 slice C, flag `flags.league_academic_passport_v1`)

`league_academic_passport(learner)` returns two things and a count of each. **Levels**: every row of the learner's enrolment ledger, newest first, with the level, section, school name, the dates it covered (`valid_from` up to but not including `valid_to`), whether it is the current one, how it was verified and why it ended (transfer, promotion, withdrawal or correction). **Highest by scope**: among the learner's FINALIZED badge awards only, the one with the best exact rank in each scope (class, school, region, national subject, national overall); a tie goes to the most recent award. Readers are the same as the cabinet (`sees_all`): the learner, an administrator, or a guardian with a consented `can_view_progress` link; anyone else gets `authorized: false` and empty lists. It is `STABLE`, writes nothing and adds no audit entry. Worked example from the test: a learner is enrolled in School A at B7, transferred to School B at B8 and then promoted to B9, so the levels read B9 (current), B8 (ended by promotion), B7 (ended by transfer) and the counts are 3 enrolments, 2 schools. Of four awards, a revoked one and a superseded one are ignored; the finalized class bronze at rank 12 and the finalized national overall diamond at rank 2 are the highest badges. No staff identity, enrolment source or revocation reason is returned. Not yet part of the passport: subject mastery history, practice and competition activity, growth, curriculum coverage, completed interventions and historical rankings. No formula, score or rank is computed here; the sample records of section 12 are unchanged. Two screens show it, `/student/passport` and `/parent/passport` (behind the same flag): they list the levels and the best badge per scope exactly as the database returned them and compute nothing.

### 11.2Q The passport's subject mastery history (BUILT, Phase 10 slice E, flag `flags.league_passport_mastery_v1`)

`league_passport_mastery(learner)` returns, for each **finished** academic period (its end date is before today), the learner's stored overall mastery index (QMI) and how each subject went. It computes nothing: it reads `quizbox_league.index_results`, the append-only evidence of section 11.2F, and the per-subject figures kept in the stored `document`. **Which result counts**: of all stored QMI rows of the learner for the period, under any policy version, the one worked out most recently (latest `computed_at`, then latest revision) is the current result; if that one is PROVISIONAL the period is left out, so a provisional figure is never shown as mastery, and a period that has not ended yet is left out too. **Per subject** it returns the title, weight, status (OFFICIAL, or PROVISIONAL when coverage is below the policy threshold, in which case mastery is empty and only the accuracy so far is shown), mastery, accuracy, coverage, and counted and required questions; subjects are ordered by weight, then title; periods newest first. Not returned: the policy version, hash, input fingerprint, who worked it out, any revision reason, per-topic detail, time figures, or any other learner. Readers are the same as the cabinet and the passport (`sees_all`). Worked example from the test: a learner's first result for a term (QMI 60) was corrected by a later revision (QMI 72), so 72 is shown with Mathematics 80 (official), Science 64 (official) and English not enough evidence yet (accuracy 70, coverage 60, 9 of 15 questions); a practice index of the same term is ignored; a term whose official result was later replaced by a provisional one is not shown; the term still running is not shown. Two screens show it as a "Subject history" section of `/student/passport` and `/parent/passport` (behind the same flag), and they display it exactly as returned. No formula, score or rank is computed here; the sample records of section 12 are unchanged. **Turning the flag on lets learners and consented guardians see official results of finished terms**, so it should follow the owner's decision on when results are released to learners.

### 11.2R The passport's practice and competition activity (BUILT, Phase 10 slice F, flag `flags.league_passport_activity_v1`)

`league_passport_activity(learner)` returns, for each academic period, how much the learner answered in each kind of activity, read from the append-only evidence ledger (section 11.2A and later). **It is a record of activity, not a score**: no policy is applied, nothing here is a mastery figure, and it is never used for ranking. **Streams**: `PRACTICE`, `ASSIGNMENT`, `COMPETITION` (challenge, sponsor and inter-school rows together) and `MOCK`. **Per stream and period**: `answered` (correct plus incorrect), `correct`, `incorrect`, `unanswered` (kept apart and not counted as answered), `accuracy_pct` (marks awarded over marks available of the answered rows, empty when there are none) and `active_days` (distinct UTC dates). A period is the one stamped on the ledger row when it was written; rows with none are listed last under an empty period. Periods newest first. **Reviews stay hidden**: a row whose latest integrity status is FLAGGED or EXCLUDED is left out without any mark, so the learner is not shown the state of a review; a row that was flagged and then cleared counts. Not returned: the source, the reference, the question, response times, review reasons, or any other learner. Readers are the same as the cabinet and the passport (`sees_all`). Worked example from the test: in one term a learner has four practice rows (three answered, one skipped, on three days, accuracy 75), a challenge and a sponsor row (competition, two answered, accuracy 50), an assignment and a mock; two more rows flagged or excluded are left out and one cleared row counts. Shown as a "Practice and competition activity" section of `/student/passport` and `/parent/passport` behind the same flag. The sample records of section 12 are unchanged: no ledger, scoring or ranking rule moved.

### 11.2S The passport's growth section (BUILT, Phase 10 slice G, flag `flags.league_passport_growth_v1`)

`league_passport_growth(learner)` returns the stored growth results (QGI, section 11.2E and 11.2F) of the learner: for each pair of a later period and an earlier baseline period, the **change** in official overall mastery in percentage points and the two overall figures it was worked out from. It computes nothing: the change, and the baseline and current values, are exactly what the stored result kept in its `document`. **Which result counts**: of all stored QGI rows for a pair, under any policy version, the one worked out most recently (latest `computed_at`, then latest revision) is the current one. Only an OFFICIAL stored growth is ever kept (a provisional or refused growth is not stored, section 11.2F rule 4), and the status is checked again. **Closed terms only**: both the later and the baseline period must have ended. Newest later period first, then newest baseline. A fall is a negative change and is shown as one. Not returned: the policy version, hash, input fingerprint, who worked it out, revision reasons, per-subject or per-topic detail, or any other learner. Readers are the same as the cabinet and the passport (`sees_all`). Worked example from the test: the second term of 2025/2026 against the first, 68 down to 65, reads minus 3; the first term of 2025/2026 against 2024/2025, first stored as plus 5 and then corrected to plus 8 (60 up to 68), reads plus 8 under the later revision; the term still running is not shown. Shown as a "Growth between terms" section of `/student/passport` and `/parent/passport` behind the same flag. The sample records of section 12 are unchanged: no ledger, scoring or ranking rule moved. **Turning the flag on lets learners and consented guardians see stored official results**, as for slice E, so it follows the owner's decision on releasing results.

### 11.2T Next milestones and locked or achievable badges (BUILT, Phase 10 slice H, flag `flags.league_milestones_v1`)

`league_milestones(learner)` answers two questions: which badges can this learner work towards, and what should they aim for next. It is `STABLE`, writes nothing and adds no audit entry. Readers are the same as the cabinet (`sees_all`). It also needs `flags.league_hierarchy`, `flags.league_badge_issuance` and `flags.league_scoring_results`.

**No live rank.** The ordering of 11.2M and 11.2N is administrator-only and unpublished, so a learner is not told a current position. The function uses the eligibility rule of 11.2N (an OFFICIAL stored result with a VERIFIED enrolment overlapping the term) only to say whether the learner has had a first official ranking. The only ranks returned are the learner's own FINALIZED badge ranks.

**Badge state**, for every APPROVED definition of the registry:

| State | Rule |
|---|---|
| `EARNED` | A FINALIZED award of this definition at the learner's current level (any level if the learner has no current enrolment). Revoked and superseded awards never count |
| `LOCKED` | Otherwise, with the first reason that applies: `NOT_OFFERED_YET` (national subject: no subject ranking exists), `NEEDS_VERIFIED_ENROLMENT`, `NEEDS_CLASS` (class badge), `NEEDS_REGION` (regional badge: the school is not placed in a region) |
| `ACHIEVABLE` | Otherwise |

The class size and the cohort of others are not looked at: the minimum cohort of the definition is stated, and issuance still decides (section 16.3 of the plan).

**Milestones**, in this order; `next` is the first:

1. `FIRST_OFFICIAL_RANKING`, while no finished term has an official overall result (QMI; the latest stored one for the term, as in 11.2Q) with a verified enrolment.
2. `FIRST_BADGE`, while the learner holds no finalized award at all.
3. For each definition that is not blocked, one step from the best finalized rank `r` at the current level (class, school, region, national):

| Best rank `r` | Milestone | Target |
|---|---|---|
| none | `ENTER_TOP_40` | the lower of 40 and the definition's `maximum_rank` |
| 31 to 40 | `UNLOCK_YELLOW` | 30 |
| 21 to 30 | `UNLOCK_GREEN` | 20 |
| 11 to 20 | `UNLOCK_BLUE` | 10 |
| 4 to 10 | `REACH_TOP_3` | 3 |
| 2 or 3 | `REACH_FIRST` | 1 |
| 1 | none | |

4. `IMPROVE_TOPIC`, up to three topics whose latest remediation status (11.2K) is not RESOLVED, newest first, title only. Only while `flags.league_curriculum_remediation` is on.
5. `PERSONAL_BEST`, the highest official overall mastery of a finished term at the learner's current level, when it is below 100.

Worked example from the test: a learner at B8 holds a class badge at rank 35, a school badge at 25 and a regional badge at 12, so the steps read unlock yellow (Top 30), unlock green (Top 20) and unlock blue (Top 10); a revoked national badge at rank 2 and a national badge earned at B7 are ignored, so the national overall step is still "enter the Top 40". The screen shows the first five milestones and every badge on the trophy cabinet, and chooses words only. No formula, score or rank is computed; the sample records of section 12 are unchanged. Defaults taken are OD-31.

### 11.2U The published leaderboard and its public page (BUILT, Phase 08, flag `flags.league_public_leaderboard_v1`)

A public board is an **approved snapshot**, never a live reading of results. `league_publication_prepare(version, period, level, category, notes)` takes the latest OFFICIAL stored result (section 11.2F) of every VERIFIED enrolment in that market, level and period, keeps a learner marked as a minor only when `learner_consent` is `granted`, leaves out `withdrawn` consent, refuses a cohort under ten (`LG_PUBLIC_COHORT_TOO_SMALL`) and stores ranking positions 1 to 40, every tie at position 40 included. Categories are MASTERY (QMI), PRACTICE (QPI), COMPETITION (QCI) and CURRICULUM (QCOI). The stored name is the first name and the initial of the last, for adults and minors alike (migration `20261215010000`). `league_publication_approve` then `league_publication_publish` make it readable, and publishing retires the earlier board of the same market, period, level and category. All of this needs the public leaderboard flag **and** `flags.league_hierarchy`, `flags.league_ranking_contract` and `flags.league_scoring_results`, and the three lifecycle calls are for administrators. **The page** `/league` filters by market, level and category only (the readers support nothing else), keeps the choice in the address, and shows exactly what `league_public_leaderboard` returns: rank, display name, value, tie, movement. A signed-in learner sees their own row from `league_public_my_rank`, or that they are not listed; a learner outside the Top 40 has no stored rank. While the flags are off the page shows only "not available yet". The page asks search engines not to index it. The sample records of section 12 are unchanged: no ledger, scoring or ranking rule moved. **Safeguards** (`20261215010000`): both public readers re-check each row when read and leave out a learner who has since withdrawn consent, been erased or deactivated, or a minor without granted consent; the others keep their ranks. `league_publication_retire(snapshot, reason)` takes an approved or published board down (administrators, reason of 10 to 500 characters, audited, nothing deleted). **Before this flag is turned on** read risk R-41: the consent that is checked is still the account consent, not a separate agreement to be listed publicly, and an unrecorded age counts as adult for consent.

### 11.2V Integrity: flags, holds and review requests (BUILT, Phase 11, flag `flags.league_integrity_v1`)

Needs `flags.league_hierarchy` and `flags.league_evidence_ledger` too. Defaults are decision **OD-32** (`PHASE_11_INTEGRITY.md`).

**Records**, all private (no browser can read them) and append-only; a correction is a new row, and a row is deleted only with the learner's account:

| Table | One row is | Written by |
|---|---|---|
| `result_flag_events` | `FLAGGED`, `CLEARED` or `CONFIRMED` on a stored result, with a reason (10 to 500). The latest per policy version, index, learner, term and baseline is its state | `league_integrity_flag_result` |
| `integrity_holds` / `integrity_hold_releases` | a hold (kind `LEARNER`, `RESULT` or `BADGE`; term and index, empty meaning all) and its one release, each with a reason | `league_integrity_hold_place`, `_release` |
| `disputes` / `dispute_decisions` | a request (statement 10 to 1000) and each decision on it (`UPHELD` or `REJECTED`, internal reason, optional message for the learner) | `league_review_open`; `league_integrity_dispute_decide` |
| `integrity_audit` | who did what, to which learner and record, and when | the functions above and watch triggers on ledger status events, badge events and snapshot status changes |

**The review queue** = ledger rows whose latest status event is `FLAGGED`, results whose latest flag event is `FLAGGED`, holds without a release, and requests without a decision. Nothing is flagged automatically.

**Does a hold apply?** There is an unreleased hold of the learner whose term is empty, or equals the term in question, or the term is unknown; and whose index is empty, or equals the index in question, or the index is unknown.

| Step | While a hold applies |
|---|---|
| `league_badge_issue` (term = award period, index unknown) | refused, `LG_HELD` |
| `league_publication_approve` / `_publish` (term and index of the snapshot; every learner who has a row) | the whole snapshot is refused, `LG_HELD` |
| a badge already issued, a leaderboard already published, computing or correcting a result | unchanged |

**Review requests.** The learner or a consented guardian may ask about a badge of the learner, or the latest official stored result of a finished term or one on a published leaderboard. One open request per result or badge, five open per learner, no deadline. Only an administrator who is not part of the family decides. A decision changes no figure by itself. The learner sees `OPEN`, `UPHELD` or `REJECTED` and the message written for them, never a reason, flag, hold or another learner.

**Screens** (behind the same switch): `/admin/league/integrity` (queue, one request with its decision form, holds, flag or hold by ID, recent decisions), linked from Academic League setup; `/student/review` and `/parent/review` (ask, and see where each request stands). They call the functions above and decide nothing themselves.

**Worked example.** Ama's Term 1 QMI is flagged "finished far faster than usual" and a `RESULT` hold is placed. A Term 1 leaderboard that lists Ama cannot be approved (`LG_HELD`), and neither can a Term 1 badge for Ama be issued; a Term 2 badge can. The hold is released with "checked, nothing wrong"; both steps now go through. The trail shows the flag, the hold, the release, the approval and the issue, each with who and when.

### 11.2W The "How Q-Badges work" page (BUILT, Phase 10 slice I, flag `flags.league_badge_guide_v1`)

`/student/badges-guide` and `/parent/badges-guide` are a fixed explanation in plain words, linked from the two trophy cabinets. They read no learner data and decide nothing, and there is no database part (the switch is screen only). The text restates rules held elsewhere: the Q material by competitive scope and the cumulative colour bands (`Q_BADGE_DESIGN_CONTRACT.md`, plan 15), issuance only from a finalized ranking, ranks 1 to 40 and a normal minimum cohort of 10 (the defaults of the badge registry), independent badges, and the Replaced and Withdrawn states of 11.2O. **Because the text is fixed, a change to a badge definition (its minimum cohort or lowest rank) must be copied into this page.** A test checks that the colours named for each band are the ones the badge artwork draws.

### 11.2X The publication screen and its two reads (BUILT, Phase 08, flag `flags.league_public_leaderboard_v1`)

`/admin/league/publication` drives the Phase 08 lifecycle: `league_publication_prepare` (approved policy version, term, level, category; fewer than ten eligible learners is refused), then `league_publication_approve` (drafts only), then `league_publication_publish` (approved only; it retires the earlier board of the same market, period, level and category). Two added **administrator-only** reads, both `STABLE`: `league_publication_list(market)` returns the newest 100 snapshots with status, scope, counts, note, dates, whether you prepared it and whether the approver was the preparer; `league_publication_rows(snapshot)` returns rank, name, value, tie and movement as the public would see them. No learner id is returned. Both refuse while any of the four switches is off. **The database does not require a second administrator**: the preparer may approve and publish. A board is taken down with `league_publication_retire` (section 11.2U); the screen asks for a reason. The registry page can revoke an award when `flags.league_badge_issuing_v1` is on. Note that preparing needs the public switch on, which also opens the public readers. The sample records of section 12 are unchanged: no ledger, scoring or ranking rule moved.


### 11.3 Accuracy, coverage and the official subject score (BUILT, slice J: section 11.2D)

```
A  (accuracy)  =  Σ marks_awarded in the sample  ÷  Σ marks_available in the sample          × 100
V  (coverage)  =  Σ over topics of min(counted in topic, quota)  ÷  Σ quotas                 × 100

subject mastery (official)  =  A   only when  V ≥ [100%]
otherwise                    PROVISIONAL: shown as "A over N of 50 questions, k of n topics"; never ranked
```

A provisional figure is **never** multiplied by coverage to make it look lower: missing evidence is not a demonstrated zero. The highest place needs the full 50-question benchmark and the highest accuracy on it.

### 11.4 Overall index (QMI) (BUILT, slice J: section 11.2D)

```
QMI = Σ over required subjects of ( weight_s × subject_mastery_s ) ÷ 100,      Σ weight_s = 100  (checked at policy approval; weights are percentages)
```

QMI is official only when every required subject is official; otherwise PROVISIONAL, with the missing subjects named. *Illustration (invented numbers):* weights 40, 30, 30 and subject scores 82, 75, 90 give (40·82 + 30·75 + 30·90) ÷ 100 = (3280 + 2250 + 2700) ÷ 100 = **82.3**. The existing practice mastery score (`mastery_records`) is a different thing and is never called QMI (decision C-08).

### 11.5 Ranking key (BUILT as stored keys and an administrator ordering, slice L: section 11.2F; the published ranking is Phase 05)

Equal scores are separated in this order, and only this order: (1) score at **[2]** decimals, higher first; (2) **mean time to finish** over the counted questions, lower first (for QMI, the sum of the subjects' total counted time); (3) the date the counted set was completed, earlier first; (4) still equal: **shared rank**. **Time never changes a score.** Proposed safeguards (5.2 point 3): one tie-break only, a per-question cap, server-measured time, and an accommodation flag that removes time from the tie-break for a learner.

### 11.6 Time to finish a question (BUILT, slice G1, flag `flags.league_time_to_finish`; formula 5A.4 confirmed by the owner on 2026-12-05)

Today the learner's browser measures seconds and sends them (`responses.response_seconds`); the database takes the number as given, so **it cannot decide a rank** and is never used. The database stamps every saved answer with its own clock (`responses.answered_at` is `now()` at each save). At submission, the live writer works out each answer's time from those stamps:

```
ttf_i = clamp( round( answered_at_i − answered_at_(i−1) ) ,  floor 1 s ,  cap 300 s )        (the first answer is measured from attempts.started_at)
```

Answers are ordered by their stamp (ties by source reference). **Illustration, reproduced by the test:** an attempt started at 10:00:00 with answers at 10:00:09, 10:00:24 and 10:06:24 has gaps 9, 15 and 360, stored as 9, 15 and **300** (the raw 360 is kept); the mean is (9 + 15 + 300) ÷ 3 = **108 s**, the total 324 s, the median 15 s.

| Rule | What the SQL does |
|---|---|
| Where it is stored | private table `quizbox_league.question_ttf`, one row per ledger row of an attempt: `seconds`, `measured` (`SERVER_GAP` or `NONE`), `raw_gap_seconds` (before clamping), `client_seconds` (the browser's figure, **for comparison only**), and the `floor_seconds` and `cap_seconds` that produced the row. Append-only: an update or a delete is refused (`LG_TTF_IMMUTABLE`); a row goes only with its ledger row |
| Not answered | an `UNANSWERED` row has no time (`NONE`, seconds null). It is left out of every mean and still scores 0. It is also **not** the "previous answer" of the next one |
| No start time | the first answer of an attempt without `started_at` is `NONE`; the next answer is measured from it |
| Before the start | an answer stamped before the start has a negative raw gap and is stored as 1 s |
| A changed answer | takes a new stamp, so it moves to the end of the order and the gaps around it change. Stated, not hidden: such answers are labelled `ASSISTED` by slice F, and the default policy leaves them out |
| Not covered | challenge answers (no per-answer stamp in the ledger path). They are counted apart (`answered_not_from_attempts`) |
| When it is written | in the same live writer as the ledger (`ledger_attempt_live`), **in a separate exception block**: whatever fails there, the ledger rows and the submission stand, and the failure is logged under source `TTF`. A backfill derives the times of attempts already in the ledger (administrator, preview first, in batches) and gives the same values the live path gives for the same stamps |

What is read, through `public.league_time_for(learner, from, to)` (a learner their own, a consented guardian, an administrator any; anyone else gets `{}`): overall `timed_answers`, `total_seconds`, `mean_seconds`, `median_seconds`; the mean per **subject** and per **topic** (the nearest subject or topic above the question's curriculum node); and a disclosure (`excluded_rows` left out, answers counted without a time, `at_floor`, `at_cap`, the browser's mean beside the server's, answers that have no subject or topic). Integrity `EXCLUDED` rows are left out, as in 11.1. For administrators: `league_time_status()` (counts by measure, cap, floor, failures) and `league_question_time_stats(min_learners, limit)`, the mean time per question across learners, shown only when at least `min_learners` (at least 2, default 5) different learners were timed on it. That is the item-statistics foundation of plan 8.4 and **not a difficulty calibration**.

**Limits, stated plainly.** A gap includes time away from the screen and, in practice, the time spent reading feedback. The cap bounds the damage of a long pause, not of a very fast guess. The bounds 1 and 300 are constants in the code until the scoring policy tables (slice H) make them approved parameters; each row records the bounds that produced it. **Time never changes a score;** only the ranking tie-break of slice L will use it. Reading cost on a large ledger, and how well the stamps reflect real thinking time on real traffic, are unmeasured.

### 11.7 Growth and the other indices (BUILT, slice K: section 11.2E)

```
growth (percentage points) = current comparable mastery − baseline comparable mastery          e.g. 76 − 52 = +24 points
```

Refused across incompatible grades, curricula or conditions. QPI (practice), QCI (competition) and QCOI (coverage) are reported separately and never merged into QMI. **Built in slice K: section 11.2E** (QPI, QCI, QCOI and QGI on request), and stored with revisions in slice L (11.2F).

### 11.8 Worked fixture for the sample (A, V, ranking) (the scores are reproduced by the slice J test; the time tie-break is reproduced by the slice L test with its own learners)

| Learner | Counted | Marks | A | Topics covered | V | Mean time | Result |
|---|---|---|---|---|---|---|---|
| X | 50 | 41 of 50 | 82.00% | 10 of 10 (quota 5 each) | 100% | 38 s | official, equal score to Y |
| Y | 50 | 41 of 50 | 82.00% | 10 of 10 | 100% | 31 s | official, ranks **above X** on time |
| Z | 30 | 28 of 30 | 93.33% | 6 of 10 | 60% | n/a | **PROVISIONAL**, not ranked: "93.3% over 30 of 50 questions, 6 of 10 topics" |

### 11.9 Governance (11.2B, stored results 11.2F and the methodology page and dry run 11.2G BUILT)

Approved policies are immutable and need two administrators (11.2B, built); which evidence a policy lets count is stated in 11.2C (built); how the counted sample, subject mastery and QMI are worked out is stated in 11.2D and the other indices in 11.2E (built). A stored result carries its **policy version and hash** and a **fingerprint of its input evidence**, and a recomputation writes a **new revision** with a reason and never overwrites (11.2F, built, for administrators only). A published score, shown to anyone else, is Phase 05; a human-readable methodology page, written from the policy itself, states every rule above for administrators (11.2G, plan 8.6, slice M); showing it to learners is Phase 05. **Who sets what (OD-18, reading confirmed by the owner on 2026-12-05):** the creator of a quiz or competition sets that quiz's own subjects, topics, size and weights, and they feed that quiz's own result and class view; the formula, its limits and the comparability rules are platform policy; a quiz feeds the **official** market ranking only if its parameters fall inside the active platform policy (the required topics, the 50-question sample and equal topic quotas).

### 11.2Y Issuing badges from stored results (BUILT, Phase 07, flag `flags.league_badge_issuing_v1`)

Migration `20261214010000`. The administrator screen `/admin/league/badges/issue` names a finished term (policy version, index, level) and a group; the database works out everything else.

| Rule | What the database does |
|---|---|
| When | only a term whose end date is today or earlier, under an APPROVED policy version (`LG_BADGE_PERIOD_OPEN` otherwise) |
| Who is ranked | verified learners of the level, in their latest enrolment of that term, active, not erased, consent not withdrawn, whose LATEST result revision is OFFICIAL |
| Order and ties | score, then total counted time, then completion date (section 11.9); equal on all three shares a rank |
| Groups | class, school, region (from the school's mapping) or the whole market for that level. National subject badges are not offered: a stored result holds no subject score |
| Badge and minimum | the approved definition of that group: at least 10 ranked learners, ranks 1 to 40 (section 11.2M rules in the registry) |
| Confirmation | the preview carries a fingerprint of the list; issuing is refused if the list has changed (`LG_BADGE_RUN_CHANGED`) |
| Held learners | keep their place and receive nothing (section 11.2V); issuing again after the release gives them the badge |
| Repeat | one award per learner, badge and group of a term. Issuing again adds only the missing ones |
| After a correction | earlier awards are not changed or removed; the preview counts the ones that no longer match |

The preview returns names, ranks and credential identifiers, no learner or school identifier. One administrator issues; no second person is required. Issuing writes one `league.badge_run_issued` audit row besides the registry's own record per award.

### 11.2Z The short tour for learners (BUILT, Phase 10, flag `flags.league_onboarding_v1`)

`/student/league-start` is the six-step introduction of plan section 18.1, linked from the trophy cabinet. Fixed text and badge artwork: it reads no learner data, saves nothing, decides nothing and has no animation. Steps 4 to 6 link to the learner's progress, trophy cabinet and practice pages. It does not remember that a learner has seen it and is not shown automatically.

### 11.2AA Badge notices (BUILT, Phase 10, flag `flags.league_badge_notices_v1`)

Migration `20261216010000`. A trigger on the registry's `ISSUED` event writes one notification to the learner: the badge name, the exact rank, the size of the ranked group and a link to the trophy cabinet; the title says when it is the first badge. One per award, so issuing a ranking again sends nothing. It also needs `flags.league_trophy_cabinet_v1`. Nothing is sent about rank movement (learners are never shown a live rank), about a revoked badge, or to guardians. A notice that fails does not stop the award. The other occasions of plan section 18.2 and a per-learner preference are not built.

### 11.2AB Sharing and checking a badge (BUILT, Phase 10, flag `flags.league_badge_verification_v1`)

Migration `20261217010000`. **Nothing can be looked up until sharing is turned on for that one award.** A guardian with the learner's progress permission may turn it on; the learner may for their own award unless recorded as a minor; either may turn it off. Choices are kept as events in `quizbox_league.badge_share_events`. `league_badge_verify(code)` needs no sign-in and returns only: badge, material, exact rank, group size, academic year and term, market, award date and whether it is valid, revoked or replaced. **No name, identifier, school, class or level.** An unshared or unknown code, an erased learner and withdrawn consent all answer "not found". Screens: `/student/badge-sharing`, `/parent/badge-sharing`, public `/verify-badge`. The code is derived from the learner, badge and ranking (it is not random), so someone who already holds all three could compute it; it still shows nothing unless shared. No certificate image or QR code is produced.

### 11.2AC Working results out and withdrawing a question (BUILT, flag `flags.league_results_console_v1`)

Migration `20261218010000`, screen `/admin/league/results`. Until now nothing in the application called `league_results_compute`. The screen lists approved policy versions and terms that have evidence and calls `league_results_compute_batch`, which runs the existing computation for 20 learners at a time until none are left; revisions and reasons work exactly as in section 11.9. **A faulty question** is withdrawn by recording the existing integrity status `EXCLUDED` on every ledger row of that question, which the eligibility rules already refuse (section 8). The administrator first sees how many answers, learners and terms are touched, and the withdrawal is refused if that number has changed. Nothing is edited or deleted, and **nobody is credited with a different answer** (re-marking is not built). Results and badges do not change by themselves: work the terms out again, then check the badges (section 11.2Y). Evidence written for the question after the withdrawal is not covered.

### 11.2AD Re-marking a question with a corrected answer (BUILT, flag `flags.league_remark_v1`)

An administrator names a question and the correct option (A to D). `league_remark_preview` counts what would change; `league_remark_apply` needs a reason of 10 to 500 characters and the same count. For each affected ledger row it **adds** a row to `quizbox_league.answer_corrections` (outcome and marks); the ledger row is never edited. `eligibility_rows` uses the latest correction where there is one, so every later figure uses the corrected mark. Stored results change only when the term is worked out again (a new revision, with a reason). Badges already issued are not changed automatically. An answer whose chosen option was not recorded cannot be re-marked and keeps its mark. The question bank is not changed. Option order is assumed to be the order stored in the bank; an assignment copy with reordered options has not been checked.

### 11.2AE Subject results and national subject badges (BUILT, flag `flags.league_subject_badges_v1`)

While on, working results out also stores each learner's subject mastery in `quizbox_league.subject_results` (append-only revisions). The national subject badge ranks, within market, term, level and subject, the learners whose latest subject result is OFFICIAL, with the same keys as other badges: mastery, then total counted time, then completion date. Cohort minimum, maximum rank, finished term, holds and the changed-list refusal are those of the badge run (11.2Y).

### 11.2AF Hall of Fame and special achievements (BUILT, flags `flags.league_hall_of_fame_v1`, `flags.league_special_awards_v1`)

Hall of Fame: FINALIZED badges ranked 1 to 3 in finished terms, for signed-in people only. The learner must pass the publication rule (active, consent not withdrawn, a recorded minor needs granted consent) and have no hold. A minor is shown by initials, others as first name and last initial.

Special achievements: every rule ships as DRAFT and gives nothing until an administrator approves it with a note. The proposed values below are **not decisions**.

| Code | Rule | Proposed value |
|---|---|---|
| TRIPLE_CROWN | first place at this many different scopes in one term | 3 |
| TITLE_DEFENDER | the same first place for this many terms in a row | 2 |
| CURRICULUM_CONQUEROR | every stored subject OFFICIAL and at or above this, in one term | 80 |
| PERFECT_SCHOLAR | official overall mastery at or above this | 100 |
| PHOENIX_SCHOLAR | official growth of at least this many points | 20 |
| Q_LEGEND | this many first places in all | 5 |

Only finished terms, FINALIZED badges and latest revisions count. Held, inactive and erased learners are left out. An award is given once and records the value in force.

### 11.2AG Badge certificates (BUILT, flag `flags.league_certificates_v1`)

`league_badge_certificate` returns the facts of one FINALIZED badge to the learner or a consented guardian. The screen draws the certificate to the supplied certificate design with a QR code to `/verify-badge?code=…`. The code finds the badge only while sharing is on (11.2AB); the screen says so when it is off.

### 11.2AH More notices (BUILT, flag `flags.league_notices_v2`)

First official result, a better overall mastery than any before, a new ring colour or the top ten, a badge at a higher level than any before, a resolved weakness and a special achievement. Each is sent once, at most five a day per learner, and the learner can turn them off. A failed notice never stops the action that caused it.

### 11.2AI Learner insights screen and the League design (screens, flags `flags.league_learner_insights_v1`, `flags.league_design_v1`)

The insights screen only arranges what existing authorised reads return; it computes no score or rank. The one thing it adds is a band word for official mastery, from the supplied design: 80 Strong, 68 Proficient, 54 Developing, 40 Needs improvement, below that Priority support. Ranks shown are confirmed badge ranks, never live positions.

## 12. Worked example with real records (sample data, produced by the SQL)

Two invented learners in one school and one term. **Ama** (B7, School A) does a teacher assignment worth 5 marks: question 1 right (2 marks), question 2 wrong, question 3 left blank, question 4 never reached. **Kofi** (B7, School A) does a self practice: question 1 right, then changed after the feedback; question 2 right; questions 3 and 4 never reached. Questions 2 and 3 are copies of each other in the bank. Capture of changed answers was switched on after Ama's answers were given and before Kofi's. All names, ids and times below are labels for the sample.

The records below are asserted by `lib/core/league-algorithm-guide-sql.test.ts`. If the SQL changes, that test fails and this section must be regenerated (`GUIDE_DUMP=<file> npx vitest run lib/core/league-algorithm-guide-sql.test.ts`).

#### 12.1 Where each learner stood (tables of section 3)

`learner_enrolments`

| learner | school | level | valid_from | valid_to | verification | source | end_reason |
|---|---|---|---|---|---|---|---|
| Ama | School A | B7 | 2026-01-05 | null | VERIFIED | ADMIN | null |
| Kofi | School A | B7 | 2026-02-01 | null | VERIFIED | ADMIN | null |

`academic_periods`

| market | academic_year | term | starts_on | ends_on |
|---|---|---|---|---|
| Ghana | 2026 | 1 | 2026-01-05 | 2026-04-03 |

#### 12.2 Ama's assignment attempt becomes four ledger rows (sections 4, 5.2, 5.5)

`evidence_ledger` (columns shown)

| source_ref | source | occurred_at | question | outcome | marks_awarded | marks_available | response_seconds | independence | evidence_quality | institution | level | enrolment_verification | period |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| response A1-Q1 | ASSIGNMENT | 2026-03-10T10:00:00Z | Q1 | CORRECT | 2 | 2 | 7 | UNKNOWN | CONTROLLED | School A | B7 | VERIFIED | 2026 T1 |
| response A1-Q2 | ASSIGNMENT | 2026-03-10T10:00:00Z | Q2 | INCORRECT | 0 | 1 | 12 | UNKNOWN | CONTROLLED | School A | B7 | VERIFIED | 2026 T1 |
| response A1-Q3 | ASSIGNMENT | 2026-03-10T10:00:00Z | Q3 | UNANSWERED | 0 | 1 | null | UNKNOWN | CONTROLLED | School A | B7 | VERIFIED | 2026 T1 |
| attempt A1:Q4 | ASSIGNMENT | *the attempt's submit time* | Q4 | UNANSWERED | 0 | 1 | null | UNKNOWN | CONTROLLED | School A | B7 | VERIFIED | null |

How to read it:

- Marks: awarded 2 + 0 + 0 + 0 = **2**; available 2 + 1 + 1 + 1 = **5** (question 1 was worth 2). Ama's score on this attempt is 2 ÷ 5 = **40.00%**, with the denominator shown. Without OD-17 the two unanswered rows would be missing and the figure would read 2 ÷ 3 = 66.67%: skipping would have raised it.
- Row 3 is a **blank** answer (a response row exists, nothing in it): `UNANSWERED`, 0. Row 4 is a question she **never reached**: no response row exists, so the row's `source_ref` is the pair `attempt:question`.
- `independence` is `UNKNOWN` on all four: her answers were given **before** the capture window opened (5.5, fourth line), and unanswered rows have nothing to observe.
- The enrolment columns are the **snapshot** of 4.1: School A, B7, `VERIFIED`. Rows 1 to 3 fall on 2026-03-10, inside term 1, so `period = 2026 T1`. Row 4 is dated by the submission, which is after term 1 ended, so its period is null.

#### 12.3 Kofi's practice attempt: a changed answer (sections 5.5, 7)

`response_revisions`

| response_id | attempt_id | question | first_is_correct | revisions |
|---|---|---|---|---|
| response K1-Q1 | attempt K1 | Q1 | true | 1 |

`evidence_ledger`

| source_ref | source | question | outcome | marks_awarded | marks_available | independence | evidence_quality |
|---|---|---|---|---|---|---|---|
| response K1-Q1 | PRACTICE | Q1 | INCORRECT | 0 | 1 | **ASSISTED** | SELF_PACED |
| response K1-Q2 | PRACTICE | Q2 | CORRECT | 1 | 1 | **INDEPENDENT** | SELF_PACED |
| attempt K1:Q3 | PRACTICE | Q3 | UNANSWERED | 0 | 1 | UNKNOWN | SELF_PACED |
| attempt K1:Q4 | PRACTICE | Q4 | UNANSWERED | 0 | 1 | UNKNOWN | SELF_PACED |

Question 1 was right, Kofi saw the result, changed the answer, and it was wrong: the trigger kept one revision row (first outcome `true`, one change), so the ledger row is `ASSISTED`. Question 2 was answered once inside the capture window, so it is `INDEPENDENT`. Whether `ASSISTED` counts in full, for less or not at all is **OPEN** (OD-16); the ledger only records the fact. All rows are `SELF_PACED` practice: whether practice counts toward the official index is decided by the policy (OD-07), not by the ledger.

#### 12.4 A review is an event, not an edit (section 8)

`evidence_status_events` for Kofi's question 2 row

| seq | ledger row | integrity_status | eligibility | reason |
|---|---|---|---|---|
| 1 | ledger row K-Q2 | FLAGGED | INELIGIBLE | Answer time under 1 second on a 40-word question, under review |
| 2 | ledger row K-Q2 | CLEAR | ELIGIBLE | Reviewed: the learner had seen the question in class; time is plausible |

The current status is the highest `seq`: `CLEAR` and `ELIGIBLE`. Both decisions, and who made them and why, stay on record. The ledger row itself still reads `CORRECT`, `INDEPENDENT` (the test asserts it did not change).

#### 12.5 Families and the way back to the attempt (sections 9, 10)

`evidence_with_family` for Ama's rows (Q2 and Q3 are copies in the bank)

| learner | question | family_key |
|---|---|---|
| Ama | Q1 | q:Q1 |
| Ama | Q2 | fractions-set-1 |
| Ama | Q3 | fractions-set-1 |
| Ama | Q4 | q:Q4 |

If Ama had answered both Q2 and Q3 in a ranked sample, the default rule (OD-15) would count **one** of them. `evidence_with_attempt` for the same rows

| source_ref | attempt | assessment | assignment | challenge attempt |
|---|---|---|---|---|
| response A1-Q1 | attempt A1 | assessment 1 | assignment 1 | null |
| response A1-Q2 | attempt A1 | assessment 1 | assignment 1 | null |
| response A1-Q3 | attempt A1 | assessment 1 | assignment 1 | null |
| attempt A1:Q4 | attempt A1 | assessment 1 | assignment 1 | null |

#### 12.6 Append-only, shown (section 2)

The same test attempts, as a signed-in database user: `update evidence_ledger set marks_awarded = 1 …`, `delete from evidence_ledger …` and `truncate evidence_status_events` are each refused with `LG_LEDGER_IMMUTABLE`; calling `ledger_append` again for an existing row with a different `independence` is refused with `LG_LEDGER_CONFLICT`; calling it with identical facts returns the existing row with `created = false` and writes nothing.

#### 12.6A Descriptive metrics of the same two learners (section 11.1)

`league_metrics_for(learner)`, overall block, called by each learner for themselves:

| learner | rows | answered | correct | incorrect | unanswered | marks_awarded | marks_available | accuracy_pct | accuracy_answered_pct | unique_questions_answered | repeat_answers | active_days | sessions |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Ama | 4 | 2 | 1 | 1 | 2 | 2 | 5 | 40 | 66.67 | 2 | 0 | 1 | 1 |
| Kofi | 4 | 2 | 1 | 1 | 2 | 1 | 4 | 25 | 50 | 2 | 0 | 1 | 1 |

What it discloses beside the figures:

| learner | d_rows_in_range | d_excluded_rows | d_flagged_rows | d_rows_without_attempt_link |
|---|---|---|---|---|
| Ama | 4 | 0 | 0 | 0 |
| Kofi | 4 | 0 | 0 | 0 |

How to read it: Ama's 40% is 2 marks of 5 (the question worth 2 marks was right, the other three questions scored 0 of 1 each, one wrong, one blank, one never reached); of the **two she answered**, 2 of 3 marks, 66.67%. Kofi's 25% is 1 of 4 marks; of the two he answered, 1 of 2, 50%. Kofi's question 2 had been flagged and then cleared (12.4); the latest review decides, so it is counted. If a reviewer had instead set it to `EXCLUDED`, Kofi's rows would read 3 and `d_excluded_rows` 1.

#### 12.6B Time to finish a question, for a third learner (section 11.6)

Esi (B7, School A) did the same assignment. Her attempt started at 10:00:00 and her answers were saved at 10:00:09, 10:00:24 and 10:06:24 by the database clock; she never reached question 4. The browser sent its own seconds (2, 4 and 8), which are kept and not used. The stored times, one row per ledger row:

| question | measured | seconds | raw_gap_seconds | client_seconds | floor_seconds | cap_seconds |
|---|---|---|---|---|---|---|
| Q1 | SERVER_GAP | 9 | 9 | 2 | 1 | 300 |
| Q2 | SERVER_GAP | 15 | 15 | 4 | 1 | 300 |
| Q3 | SERVER_GAP | 300 | 360 | 8 | 1 | 300 |
| Q4 | NONE | null | null | null | 1 | 300 |

What she reads of it:

| learner | timed_answers | total_seconds | mean_seconds | median_seconds | at_cap | at_floor | unanswered_rows | answered_without_time |
|---|---|---|---|---|---|---|---|---|
| Esi | 3 | 324 | 108 | 15 | 1 | 0 | 1 | 0 |

How to read it: Q3's gap was 6 minutes, so it is stored as the 300-second cap and the real 360 is kept in `raw_gap_seconds`; Q4 has no time and is left out of the mean while its 0 marks stay in her accuracy (11.1); the mean is (9 + 15 + 300) ÷ 3 = 108 seconds, the figure the specification of 11.6 gives.

#### 12.6C A scoring policy: draft, dry run, approval, and which version applies (section 11.2B)

The administrator drafts policy `quizbox-subject` for Mathematics (8 topics) and English (3 topics), weights 50 and 50, effective in 7 days. A second administrator runs the dry run, which writes nothing:

| title | weight | topics | quota_per_topic | remainder |
|---|---|---|---|---|
| Mathematics | 50 | 8 | 6 | 2 |
| English | 50 | 3 | 16 | 2 |

Mathematics: ⌊50 ÷ 8⌋ = 6 and 50 − 8 × 6 = 2, so six topics of 6 and two of 7 questions once the two extra questions are given to the topics with the most available questions. English: ⌊50 ÷ 3⌋ = 16 and 50 − 3 × 16 = 2. When the administrator who drafted the version tries to approve it, the database refuses with `LG_SELF_APPROVAL`; the second administrator approves it, and the fingerprint is stored (64 hexadecimal characters, equal to the SHA-256 of the stored parameters text, a bar and the effective date, which the test recomputes). The history of the policy:

| event | actor_user_id | note |
|---|---|---|
| CREATED | Administrator | null |
| DRAFTED | Administrator | first draft |
| APPROVED | Second administrator | agreed with the curriculum team |

A second version (the same parameters with one decimal, effective in 30 days) is then approved by the second administrator. Which version applies on a day:

| on | version | score_decimals |
|---|---|---|
| today | none | null |
| today + 6 days | none | null |
| today + 7 days | version 1 | 2 |
| today + 29 days | version 1 | 2 |
| today + 30 days | version 2 | 1 |

How to read it: before day 7 no version applies, so nothing may be ranked under this policy; from day 7 version 1 applies; from day 30 version 2 applies, and a result computed on day 20 is never re-read under version 2.

#### 12.6D Which evidence counts: the same eight answers under two versions (section 11.2C)

Ama's four assignment answers (12.2) and Kofi's four practice answers (12.3). Under the **default** rules, a version with no extra parameters, nothing counts: Ama's answers have independence `UNKNOWN` and there is no cut-off date, and Kofi's are practice, which is not a counted source:

| learner | source | question | outcome | independence | verdict |
|---|---|---|---|---|---|
| Ama | ASSIGNMENT | Q1 | CORRECT | UNKNOWN | INDEPENDENCE_UNKNOWN |
| Ama | ASSIGNMENT | Q2 | INCORRECT | UNKNOWN | INDEPENDENCE_UNKNOWN |
| Ama | ASSIGNMENT | Q3 | UNANSWERED | UNKNOWN | INDEPENDENCE_UNKNOWN |
| Ama | ASSIGNMENT | Q4 | UNANSWERED | UNKNOWN | INDEPENDENCE_UNKNOWN |
| Kofi | PRACTICE | Q1 | INCORRECT | ASSISTED | SOURCE_NOT_COUNTED |
| Kofi | PRACTICE | Q2 | CORRECT | INDEPENDENT | SOURCE_NOT_COUNTED |
| Kofi | PRACTICE | Q3 | UNANSWERED | UNKNOWN | SOURCE_NOT_COUNTED |
| Kofi | PRACTICE | Q4 | UNANSWERED | UNKNOWN | SOURCE_NOT_COUNTED |

A second version counts practice too (`PRACTICE/SELF_PACED`) and accepts unknown independence before 2099-12-31:

| key | value |
|---|---|
| counted_evidence | ASSIGNMENT/CONTROLLED, MOCK/SELF_PACED, SPONSOR/COMPETITION, PRACTICE/SELF_PACED |
| unknown_independence_before | 2099-12-31 |
| accepted_enrolment_verification | VERIFIED |
| repeat_rule | FIRST_ELIGIBLE |

The same answers under it:

| learner | source | question | outcome | independence | verdict |
|---|---|---|---|---|---|
| Ama | ASSIGNMENT | Q1 | CORRECT | UNKNOWN | COUNTED |
| Ama | ASSIGNMENT | Q2 | INCORRECT | UNKNOWN | COUNTED |
| Ama | ASSIGNMENT | Q3 | UNANSWERED | UNKNOWN | REPEAT_IN_FAMILY |
| Ama | ASSIGNMENT | Q4 | UNANSWERED | UNKNOWN | COUNTED |
| Kofi | PRACTICE | Q1 | INCORRECT | ASSISTED | ASSISTED_EVIDENCE |
| Kofi | PRACTICE | Q2 | CORRECT | INDEPENDENT | COUNTED |
| Kofi | PRACTICE | Q3 | UNANSWERED | UNKNOWN | REPEAT_IN_FAMILY |
| Kofi | PRACTICE | Q4 | UNANSWERED | UNKNOWN | COUNTED |

How to read it: Ama's Q1, Q2 and Q4 count; **Q3 is a copy of Q2** (the same duplicate group, section 9) and Q2 was answered, so Q3 is a repeat even though it is a blank. Kofi's Q1 was changed after feedback and is `ASSISTED`, so it never counts; Q2 counts; Q3 is the copy of the answered Q2, a repeat; Q4 counts as an unanswered question with 0 marks. Ama has three counted answers out of four and Kofi two out of four.

#### 12.6E Subject mastery and QMI: a blueprint of 8 questions, three learners (section 11.2D)

A policy with a sample of 8 questions and two required subjects: Mathematics (weight 60, four topics) and English (weight 40, three topics). Every learner's answers are independent assignment answers and the policy accepts them. Esi answered everything and re-answered one Mathematics question (Number), Yaw only Mathematics, Efua half of Mathematics.

league_mastery_blueprint(version): the topics of each required subject and the quota of each, for a sample of 8 (English: 8 over 3 topics is 3, 3 and 2; the remainder goes to the topics with the most questions in the bank):

| subject | weight | topic | bank_families | quota |
|---|---|---|---|---|
| Mathematics | 60 | Algebra | 3 | 2 |
| Mathematics | 60 | Data | 3 | 2 |
| Mathematics | 60 | Geometry | 3 | 2 |
| Mathematics | 60 | Number | 3 | 2 |
| English | 40 | Grammar | 4 | 3 |
| English | 40 | Reading | 5 | 3 |
| English | 40 | Writing | 2 | 2 |

league_mastery_preview(version, learner): each learner's subjects (mastery is empty unless the subject is OFFICIAL; the accuracy and the counts are always shown)

| learner | subject | weight | status | mastery | accuracy_pct | counted | coverage_pct | topics | seconds |
|---|---|---|---|---|---|---|---|---|---|
| Esi | Mathematics | 60 | OFFICIAL | 87.5 | 87.5 | 8 of 8 | 100 | 4 of 4 | 160 |
| Esi | English | 40 | OFFICIAL | 75 | 75 | 8 of 8 | 100 | 3 of 3 | 240 |
| Yaw | Mathematics | 60 | OFFICIAL | 100 | 100 | 8 of 8 | 100 | 4 of 4 | 0 |
| Yaw | English | 40 | PROVISIONAL | null | null | 0 of 8 | 0 | 0 of 3 | 0 |
| Efua | Mathematics | 60 | PROVISIONAL | null | 75 | 4 of 8 | 50 | 3 of 4 | 0 |
| Efua | English | 40 | PROVISIONAL | null | null | 0 of 8 | 0 | 0 of 3 | 0 |

the QuizBox Mastery Index of each learner (official only when every required subject is OFFICIAL and the weights add to 100)

| learner | status | value | weights_sum | missing | total_seconds |
|---|---|---|---|---|---|
| Esi | OFFICIAL | 82.5 | 100 | none | 400 |
| Yaw | PROVISIONAL | null | 100 | English | 0 |
| Efua | PROVISIONAL | null | 100 | Mathematics, English | 0 |

where each learner's rows went (Esi's first answer in Number was wrong and older, so only the latest two of her three answers there are in the sample)

| learner | rows | eligible | in_sample | over_quota | not_in_a_required_topic | not_eligible |
|---|---|---|---|---|---|---|
| Esi | 17 | 17 | 16 | 1 | 0 | 0 |
| Yaw | 8 | 8 | 8 | 0 | 0 | 0 |
| Efua | 4 | 4 | 4 | 0 | 0 | 0 |

How to read it: the blueprint is the same for every learner. **Esi** has 8 of 8 in each subject, so both are official: 87.5 in Mathematics (7 of 8 marks) and 75 in English (6 of 8), and QMI = (60 × 87.5 + 40 × 75) ÷ 100 = (5250 + 3000) ÷ 100 = **82.5**. Her 17 rows give 16 in the sample, because her older wrong answer in Number lies beyond that topic's quota of 2 and is `OVER_QUOTA`: it is kept in the ledger and shown here, but it does not count. **Yaw** is official in Mathematics (100) but has no English evidence, so English is provisional with no mastery and **QMI is empty**: his 100 is never averaged with a zero for English. **Efua** answered 4 of the 8 required Mathematics questions in 3 of 4 topics: her accuracy is 75, but with coverage 50% (below the threshold) the subject is provisional and shows no mastery, and QMI is empty with both subjects missing.

#### 12.6F The other indices, growth and stored results: three learners, two terms (sections 11.2E and 11.2F)

The same policy as 12.6E (a sample of 8; Mathematics 60 and English 40; level B7) with a second term added. Esi also did practice (Mathematics 6 of 8, English 4 of 8). Yaw also took a school competition (Mathematics 8 of 8, English 7 of 8). Efua is as in 12.6E. For growth, a second policy requires Mathematics alone (weight 100) at levels B7 and B8: Esi answers every Mathematics question right in term 2; Yaw does nothing in term 2; Kwame answers every question right in both terms but moves from B7 to B8 on 2026-06-01.

league_indices_preview(version, learner, period): the four indices of each learner in term 1 (each reads its own evidence: assignments for QMI, practice for QPI, competitions for QCI; QCOI is coverage of the QMI evidence):

| learner | QMI | QPI | QCI | QCOI |
|---|---|---|---|---|
| Esi | OFFICIAL 82.5 | OFFICIAL 65 | PROVISIONAL none | OFFICIAL 100 |
| Yaw | PROVISIONAL none | PROVISIONAL none | OFFICIAL 95 | OFFICIAL 60 |
| Efua | PROVISIONAL none | PROVISIONAL none | PROVISIONAL none | OFFICIAL 30 |

league_growth_preview(version, learner, term 1, term 2): growth in percentage points for the Mathematics-only policy, and the comparisons that are refused:

| learner | status | reason | value | term_1 | term_2 | level_term_1 | level_term_2 |
|---|---|---|---|---|---|---|---|
| Esi | OFFICIAL | none | 12.5 | 87.5 | 100 | B7 | B7 |
| Yaw | PROVISIONAL | CURRENT_NOT_OFFICIAL | null | 100 | none | B7 | none |
| Kwame | REFUSED | LEVEL_NOT_COMPARABLE | null | 100 | 100 | B7 | B8 |

league_results_read(version, term 1, learner): what was stored for each learner, revision 1 (the value, the time and the date are the ranking keys; Yaw and Efua have no QMI figure yet):

| learner | index | revision_no | status | value | total_seconds |
|---|---|---|---|---|---|
| Esi | QCI | 1 | PROVISIONAL | null | 0 |
| Esi | QCOI | 1 | OFFICIAL | 100 | null |
| Esi | QMI | 1 | OFFICIAL | 82.5 | 400 |
| Esi | QPI | 1 | OFFICIAL | 65 | 0 |
| Yaw | QCI | 1 | OFFICIAL | 95 | 0 |
| Yaw | QCOI | 1 | OFFICIAL | 60 | null |
| Yaw | QMI | 1 | PROVISIONAL | null | 0 |
| Yaw | QPI | 1 | PROVISIONAL | null | 0 |
| Efua | QCI | 1 | PROVISIONAL | null | 0 |
| Efua | QCOI | 1 | OFFICIAL | 30 | null |
| Efua | QMI | 1 | PROVISIONAL | null | 0 |
| Efua | QPI | 1 | PROVISIONAL | null | 0 |

league_results_read(version, term 1, Esi, QMI, history): a changed input is a new revision with its reason; revision 1 stays:

| revision_no | value | reason |
|---|---|---|
| 1 | 82.5 | none |
| 2 | 67.5 | two later answers in Number were added |

league_results_order(version, term 1, QCOI): the stored official results in ranking order (QCOI has no time, so equal values share a rank):

| rank | learner | value | shared |
|---|---|---|---|
| 1 | Esi | 100 | false |
| 2 | Yaw | 60 | false |
| 3 | Efua | 30 | false |

How to read it: each index reads its own evidence. **Esi** has QMI 82.5 from her assignments (12.6E) and QPI **65** from her practice: Mathematics 6 of 8 is 75 and English 4 of 8 is 50, and (60 × 75 + 40 × 50) ÷ 100 = 65. She has no competition answers, so QCI is provisional. **Yaw** has no English assignment, so QMI is provisional, but his competition gives QCI (60 × 100 + 40 × 87.5) ÷ 100 = **95**. QCOI is coverage only: Esi covered every required question (100), Yaw covered Mathematics but not English (60) and Efua covered 4 of 8 Mathematics questions (30), whatever the answers were. **Growth:** Esi's Mathematics went from 87.5 to 100, **+12.5 points**; Yaw has no official figure in term 2, so his growth is provisional with the reason `CURRENT_NOT_OFFICIAL`; Kwame's two terms are both 100, but his answers were given at B7 and then B8, so the comparison is **refused** and no figure is given. **Stored results:** the first table is revision 1 of each result for the three learners (the time and the date of the counted set are kept as the ranking keys: Esi's QMI took 400 seconds). Two later wrong answers in Number change Esi's QMI inputs, so computing again without a reason is refused; with a reason it stores revision 2 (67.5) of QMI and of QCOI (whose inputs changed although its figure did not) and leaves QPI and QCI alone, and revision 1 stays. The last table orders QCOI, which has no time: three different values, three ranks, no tie. The verify call finds all twelve stored results still come out the same.

#### 12.6G The scoring dry run: counts only, for the learners of 12.6F (section 11.2G)

The same data as 12.6F, after the correction was stored. The dry run is called with the sample policy and then with the growth policy. It returns no learner and no figure of a learner.

#### league_scoring_dry_run(version, term 1): the counts for the four indices of every learner with evidence in term 1 (counts only: no learner and no figure of a learner; the last column counts the counted answers that have no stored time, and QCOI carries no time)

| index | learners | official | provisional | counted_answers | untimed_answers |
|---|---|---|---|---|---|
| QCI | 6 | 1 | 5 | 16 | 16 |
| QMI | 6 | 1 | 5 | 36 | 22 |
| QPI | 6 | 1 | 5 | 16 | 16 |
| QCOI | 6 | 6 | 0 | 36 | n/a |

#### league_scoring_dry_run(version, term 1): what storing now would do (Esi, Yaw and Efua are already stored and unchanged, so the other three learners would each get four new results)

| learners_total | new | revised | unchanged | not_stored | needs_reason |
|---|---|---|---|---|---|
| 6 | 12 | 0 | 12 | 0 | false |

#### league_scoring_dry_run(version, term 2, term 1): the growth counts and why some are not official (each reason is a count of learners)

| learners | official | provisional | refused | reasons | would_store_new | would_store_not_stored |
|---|---|---|---|---|---|---|
| 2 | 1 | 0 | 1 | LEVEL_NOT_COMPARABLE 1 | 1 | 1 |

How to read it: six learners have evidence in term 1 (Ama and Kofi from the first example, and Esi, Yaw, Efua and Kwame). **Only Esi has an official QMI** (after the correction stored in 12.6F), and only Esi has an official QPI and Yaw an official QCI, so each shows one official and five provisional. QCOI is official for all six because coverage always has a figure when the blueprint can be filled (zero when nothing counted); it carries no time. The last column of the first table counts the counted answers that have no stored time: 22 of the 36 counted QMI answers, and all 16 of the practice and competition answers, were written without a time in this example, and such an answer would count as zero seconds in the tie-break, which is the limit recorded in R-35. The second table shows that, with Esi, Yaw and Efua already stored and unchanged (twelve results), storing now would add twelve new results for the other three learners and revise nothing. The third table is the growth between the two terms: of the two learners with evidence in term 2, Esi has an official growth, which would be stored, and Kwame's comparison is refused because he changed level, which would not be stored.

#### 12.6H The curriculum drill-down: one learner opened down a subject (section 11.2H)

A new subject, Science, with one strand, one sub-strand, one topic and two learning indicators. Esi answers three questions on the first indicator (right, right, wrong), one on the second (wrong) and one on the topic itself (right). The policy samples four questions. One question she answered on the first indicator was also mapped to the second.

#### league_curriculum_drilldown(version, Esi, term 1): the top level, one row per required subject (the sample is 4 questions in one topic, so all four of her answers on or under it are in the sample)

| subject | answers | eligible | in_sample | eligible_marks | eligible_accuracy_pct | reconciles |
|---|---|---|---|---|---|---|
| Science | 5 | 5 | 4 | 3 | 60 | true |

#### league_curriculum_drilldown(version, Esi, term 1, node): the same learner opened level by level, subject, strand, sub-strand, topic, indicator (each line equals the lines below it plus the answers placed on it itself; the topic has one answer of its own, so its five are three, one and one)

| node | type | answers | eligible | in_sample | eligible_accuracy_pct | reconciles |
|---|---|---|---|---|---|---|
| Science | subject | 5 | 5 | 4 | 60 | true |
| > Living things | strand | 5 | 5 | 4 | 60 | true |
| > > Plants | sub_strand | 5 | 5 | 4 | 60 | true |
| > > > Photosynthesis | topic | 5 | 5 | 4 | 60 | true |
| > > > > Explains the process | learning_indicator | 1 | 1 | 1 | 0 | true |
| > > > > Names the inputs | learning_indicator | 3 | 3 | 2 | 66.67 | true |

#### league_curriculum_drilldown(version, Esi, term 1, Explains the process): the answers behind one indicator: her own wrong answer, and the correct answer to a question the content team also mapped here, shown as shared (it adds nothing to this indicator's total)

| outcome | counted | place | shared |
|---|---|---|---|
| CORRECT | true | OVER_QUOTA | true |
| INCORRECT | true | IN_SAMPLE | false |

#### league_curriculum_shape(version, term 1): what the curriculum below the required subjects looks like (counts only: no learner)

| node_type | nodes | with_bank_questions | with_evidence |
|---|---|---|---|
| learning_indicator | 2 | 0 | 2 |
| strand | 1 | 0 | 0 |
| sub_strand | 1 | 0 | 0 |
| subject | 1 | 0 | 0 |
| topic | 1 | 1 | 1 |

How to read it: the subject, the strand, the sub-strand and the topic all say 5 answers, because every answer sits at or below the topic. The sample holds the latest four of her five, so one correct answer is eligible but over the quota. The two indicators add up to the topic's five only with the one answer placed on the topic itself. The second indicator has one answer of its own, and a correct answer that belongs to the first indicator is listed there as shared and adds nothing to its total.

#### 12.6I Evidence sufficiency: two learners on the same topic (section 11.2I)

Same Science topic, same policy, the thresholds in force being the proposed defaults (three questions, two days, 80 per cent). Kofi answers the first indicator right three times over two days, and the second right once and wrong once. Esi's answers are those of 12.6H, all given on one day.

#### league_curriculum_thresholds_get(Ghana): the thresholds in force when nothing has been set (the proposed defaults, OD-29)

| parameter | value |
|---|---|
| schema_version | 1 |
| min_distinct_questions | 3 |
| min_distinct_days | 2 |
| verified_accuracy_pct | 80 |
| deficiency_accuracy_pct | 50 |
| independent_share_pct | 0 |

#### league_curriculum_sufficiency(version, Kofi, term 1, Photosynthesis): the topic and its two indicators. Kofi answered the first indicator right three times over two days and the second right once and wrong once

| node | state | questions | days | accuracy_pct | indicators | verified | developing | without_enough |
|---|---|---|---|---|---|---|---|---|
| Photosynthesis (the topic) | VERIFIED | 5 | 2 | 80 | 2 | 1 | 0 | 1 |
| > Explains the process | INSUFFICIENT_EVIDENCE | 2 | 2 | 50 | 1 | 0 | 0 | 1 |
| > Names the inputs | VERIFIED | 3 | 2 | 100 | 1 | 1 | 0 | 0 |

#### league_curriculum_sufficiency(version, Kofi, term 1): the subject, with the coverage of the indicators below it

| node | state | questions | days | accuracy_pct | indicators | verified | developing | without_enough |
|---|---|---|---|---|---|---|---|---|
| Science | VERIFIED | 5 | 2 | 80 | 2 | 1 | 0 | 1 |

#### league_curriculum_sufficiency(version, Esi, term 1, Photosynthesis): Esi answered everything on one day, so nothing is verified yet, however many she got right

| node | state | questions | days | accuracy_pct | indicators | verified | developing | without_enough |
|---|---|---|---|---|---|---|---|---|
| Photosynthesis (the topic) | INSUFFICIENT_EVIDENCE | 5 | 1 | 60 | 2 | 0 | 0 | 2 |
| > Explains the process | INSUFFICIENT_EVIDENCE | 1 | 1 | 0 | 1 | 0 | 0 | 1 |
| > Names the inputs | INSUFFICIENT_EVIDENCE | 3 | 1 | 66.67 | 1 | 0 | 0 | 1 |

How to read it: Kofi's topic is verified at exactly 80 per cent (four right of five, over two days), but only one of its two indicators is: the second has two questions, below the three the thresholds ask for. The coverage columns say so. Esi's topic has five answers but all on one day, so nothing is verified, however many she got right.

#### 12.6J Deficiency and recommendation: two learners on the same topic (section 11.2J)

Same Science topic, same policy, the proposed defaults (below 50 per cent is a deficiency). Esi, who answered everything on one day in 12.6I, now answers the second indicator wrong on two more days. Kofi is as in 12.6I.

#### league_curriculum_deficiencies(version, Esi, term 1): the topics below the line. Esi has now answered the topic on three days and is mostly wrong, so it is a deficiency, and the bank can serve it; nothing is assigned or sent

| node | kind | state | questions | days | accuracy_pct | action | bank_questions |
|---|---|---|---|---|---|---|---|
| Photosynthesis | DEFICIENCY | DEVELOPING | 7 | 3 | 42.86 | PRACTISE_NODE | 3 |

#### league_curriculum_deficiencies(version, Kofi, term 1): Kofi has no deficiency and no gap, so nothing is listed (a topic with too little evidence would be a gap in evidence, never a deficiency)

| node | kind | state | questions | days | accuracy_pct | action | bank_questions |
|---|---|---|---|---|---|---|---|
| (none) | - | - | 0 | 0 | - | none | 0 |

#### league_curriculum_deficiency_counts(version, term 1): counts only, no learner named: how many learners were looked at, how many show a deficiency, how many have a gap in evidence, and whether the bank can serve it

| learners_total | looked_at | with_a_deficiency | deficiencies | without_bank | gaps_in_evidence | nodes_with_a_deficiency |
|---|---|---|---|---|---|---|
| 7 | 7 | 1 | 1 | 0 | 5 | 1 |

How to read it: Esi's topic now has enough evidence (seven questions over three days), so it is a deficiency at 42.86 per cent, and the bank holds three questions for it, so it is recommended for practice (nothing is assigned). Kofi's topic is verified, so nothing is listed. The counts show one learner with one deficiency, no deficiency without bank questions, and the five other topic-and-learner pairs without enough evidence as gaps in evidence, not as deficiencies. No learner is named in them.

#### 12.6K Remediation and current counts (section 11.2K)

#### Remediation status changes for the sample topic

| trigger | status |
|---|---|
| Sufficient evidence below the deficiency line | OPEN |
| Existing assignment targets the learner and node | ASSIGNED |
| New sufficient evidence improves accuracy | IMPROVING |
| New evidence reaches verified | RESOLVED |
| New evidence after resolution supports a renewed finding | REOPENED |

#### Remediation counts report only the latest status of each case

| total | OPEN | ASSIGNED | IMPROVING | RESOLVED | REOPENED |
|---|---|---|---|---|---|
| 1 | 0 | 0 | 0 | 0 | 1 |

## 13. Open decisions that change a figure

| ID | Question | Assumed until decided | Affects |
|---|---|---|---|
| OD-01 | Mastery band cut-offs and names (plan: 80, 68, 54, 40) | Plan bands, League screens only | Labels, not scores |
| OD-07 | Which evidence counts for ranking | Controlled assessments (assignments) only, **and** mock exams and sponsor competitions count; practice, challenges and inter-school do not. **Confirmed by the owner on 2026-12-05**, built in slice I as the default of `counted_evidence` | 11.2C |
| OD-14 | Smallest cohort for showing any ranking | At least 10 learners with enough evidence (recommendation) | Ranking display |
| OD-15 | How repeated questions are credited | First answer per family. **Confirmed by the owner on 2026-12-05**, built in slice I (`repeat_rule` FIRST_ELIGIBLE) | 11.2C |
| OD-16 | How `ASSISTED` and `UNKNOWN` evidence counts | Independent only, with a cut-off date for older evidence: `UNKNOWN` counts only before `unknown_independence_before`, `ASSISTED` never. **Confirmed by the owner on 2026-12-05**, built in slice I | 11.2C |
| OD-21 | Defaults taken for the descriptive metrics (slice G): only `EXCLUDED` rows are left out, `FLAGGED` rows are kept and disclosed; days are UTC; sessions are submitted attempts only | As stated; **confirmed by the owner on 2026-12-05** | 11.1 |
| OD-22 | Defaults taken for time to finish (slice G1): no `CLIENT` measure is stored; answers ordered by their database stamp; gaps rounded to whole seconds; excluded rows left out; subject and topic are the nearest curriculum ancestors of the question's node; per-question statistics need at least 2 (default 5) learners; the bounds 1 s and 300 s are constants until slice H | As stated; formula 5A.4 itself **confirmed by the owner on 2026-12-05** | 11.6 |
| OD-18 | Who sets parameters and who approves policies | Creators set their own quiz's subjects, topics, size and weights (they feed that quiz's own result); the formula, limits and comparability are platform policy; a quiz feeds the official ranking only inside the active policy; **two administrators** approve a policy version, one drafts and a different one approves. **Reading and approval rule confirmed by the owner on 2026-12-05** | 11.2B, 11.9 |
| OD-23 | Defaults taken for the policy tables (slice H): a subject's topics are every descendant of type topic at any depth; one open draft per policy; the drafter may withdraw their own draft; the time floor may be 0; levels and subjects are required only at approval; a policy can be retired from today onward; any market member can read the applying policy | As stated; awaiting confirmation | 11.2B |
| OD-24 | Defaults taken for the eligibility rules (slice I): an answer nobody reviewed is not blocked (only `FLAGGED`, `EXCLUDED` and `INELIGIBLE` block); only `VERIFIED` enrolments count; an answer that is a repeat is judged inside the market and the period asked for; an answered row beats an earlier unanswered row of the same family; a row with no question in the bank cannot count; the cut-off date is read in UTC and the cut-off day itself is not "before"; with no cut-off date no `UNKNOWN`-independence answer counts, so nothing written so far counts until independence is recorded or a cut-off is set | As stated; awaiting confirmation | 11.2C |
| OD-20 | The subject formula | Proposal 11.2 to 11.6, numbers accepted 2026-12-04; 5A.4 confirmed 2026-12-05; the sample, accuracy, coverage and QMI (5A.1 to 5A.3, 5A.5) built in slice J (11.2D) and awaiting the owner's check of the defaults in OD-25 | All of section 11 |
| OD-25 | Defaults taken for subject mastery and QMI (slice J): a subject's topics are every topic below it (nearest required subject wins); a row belongs to its nearest topic; the quota depends on the bank (active, approved or validated, distinct families), never the learner; the remainder goes to the topics with the biggest bank, ties by topic id; the sample is the most recent counted rows per topic; time is re-clamped to the policy bounds; QMI is the weighted mean of the subject figures **as shown** (rounded) and is empty unless every subject is official and the weights add to 100; nothing is stored | As stated; awaiting confirmation | 11.2D |
| OD-26 | Defaults taken for the other indices (slice K): QPI reads `PRACTICE` with `SELF_PACED` and QCI reads `SPONSOR`, `CHALLENGE` and `INTERSCHOOL` competition evidence, both lists being policy parameters; each uses the same blueprint, coverage threshold, rounding and first-answer rule as QMI, the rule applied inside its own stream; QCOI is the weights times the coverage of the QMI evidence, official when the weights add to 100 and every subject has a quota, whatever the answers were; QGI is the difference of the QMIs as shown, under one version, only when both are official and the counted answers of both periods are at the same single level and the baseline starts first, and is refused (not estimated) across a change of level; nothing is stored | As stated; awaiting confirmation | 11.2E |
| OD-27 | Defaults taken for stored results (slice L): only an approved version stores; one series of revisions per version, index, learner and period (and baseline); a new revision when the input fingerprint, status or value differs, and always with a reason; a refused or provisional growth is not stored; the ranking keys are value (higher first), total counted seconds (lower first), completion date (earlier first), then a shared rank, with QCOI and QGI tying on value alone; only administrators read; nothing is published and no cohort rule applies yet | As stated; awaiting confirmation | 11.2F |
| OD-28 | **Defaults taken for the scoring dry run and the methodology page** (slice M): the dry run is for administrators only, works on any version and writes nothing, returns counts only (no learner and no learner's figure) and may look at a fixed sample of learners; the methodology page is written from the policy version itself and is shown to administrators only; showing it to learners, teachers and parents, and the wording they see, wait for Phase 05 | As stated; awaiting confirmation | 11.2G |
| OD-29 | **What "enough evidence" and "verified" mean** (slice O, proposed in `PHASE_04_SCOPE.md` 4 and built as proposed): at least 3 distinct questions on at least 2 days, an accuracy of at least 80 per cent, and no required independent share; a deficiency below 50 per cent (slice P) | A single correct answer must never verify, and the numbers decide who is called verified | Phase 04 (O) | **Built as proposed, awaiting the owner.** The numbers are stored as a versioned setting, so changing them needs no code change; run `league_curriculum_shape` on Preview first (R-38) |
| OD-32 | Defaults taken for integrity and disputes (Phase 11): no automatic flags; a hold stops badge issue and leaderboard approval and publication, not what is already public, and only while the switch is on; learner or consented guardian may ask, no deadline, five open at most; an administrator outside the family decides and the decision changes no figure by itself | As stated; awaiting confirmation | 11.2V |
| OD-30 | **Indicators that share a question** (slice N, proposed in `PHASE_04_SCOPE.md` 5 and built as proposed): the answer stays on its question's own node for every total; an empty additive link table may list further indicators, where the answer is listed as shared and adds nothing to a total | The plan names a test for double counting | Phase 04 (N) | **Built as proposed, awaiting the owner.** OD-29 (the thresholds for sufficient evidence) is not built: it belongs to slice O |
| OD-31 | **Defaults taken for milestones** (Phase 10 slice H): no live rank is shown to a learner; progression is from confirmed badge ranks at the current level; after the Top 10 the next steps are the Top 3 and first place; a verified deficiency is an open remediation topic (title only, only while remediation is on); the personal best is the highest official overall mastery of a finished term at the current level, even if the policy version differed; the national subject badge is locked until a subject ranking exists; "achievable" does not check the size of the learner's class | As stated; awaiting confirmation | 11.2T |
| Decided | OD-17 unanswered is graded 0; OD-19 the system generates blueprints from topics and quantity only (built in slice J, 11.2D); C-14 learners under 18 appear as first name plus initial with parent or teacher consent | built (OD-17) / specified | 5.2, 11.2 |

## 14. Switches and the order to turn them on

All flags are in `platform_settings` (key `flags.<name>`, default `false`), shown in Admin, Feature switches.

| Order | Flag | Turns on | Needs |
|---|---|---|---|
| 1 | `flags.league_hierarchy` | regions, districts, periods, enrolments, and every League function | none |
| 2 | `flags.league_enrolment_sync` | keeping enrolments in step with class and level changes | 1 |
| 3 | `flags.league_response_revisions` | the capture of changed answers and its windows | turn on **before** 5 and 6: older evidence cannot be relabelled |
| 4 | `flags.league_evidence_ledger` | the ledger, its writer and its functions | 1 |
| 5 | `flags.league_ledger_live` | live writing of challenge answers | 4 |
| 6 | `flags.league_ledger_live_attempts` | live writing of assignment, practice, sponsor and mock answers | 4 (and 3) |
| 7 | `flags.league_scoring_descriptive` | the descriptive metrics of section 11.1 | 4 |
| 8 | `flags.league_time_to_finish` | deriving and reading the time of each answer (section 11.6); the live derivation also needs flag 6 to have ledger rows to work on | 4 |
| 9 | `flags.league_scoring_policy` | creating, drafting, approving and reading scoring policies (section 11.2B). Nothing reads a policy yet, so turning it on changes no figure | 1 |
| 10 | `flags.league_scoring_eligibility` | reading which evidence counts (section 11.2C) and the four extra policy parameters. Nothing scores anyone yet, so turning it on changes no figure | 1, 4 and 9 |
| 11 | `flags.league_scoring_mastery` | computing a counted sample, subject mastery and QMI on request (section 11.2D). Nothing is stored, ranked or shown to a learner, so turning it on changes no figure anyone sees | 1, 4, 9 and 10 |
| 12 | `flags.league_scoring_indices` | working out QPI, QCI, QCOI and growth on request and the two extra policy parameters (section 11.2E). Nothing is stored, ranked or shown to a learner, so turning it on changes no figure anyone sees | 1, 4, 9, 10 and 11 |
| 13 | `flags.league_scoring_results` | storing the indices of a period under an approved version, with revisions, and reading or ordering the stored results, for administrators only (section 11.2F). Nothing is published, so turning it on changes nothing anyone but an administrator sees | 1, 4, 9, 10, 11 and 12 |
| 14 | `flags.league_scoring_review` | the administrator scoring dry run, counts only, and the page that shows it (section 11.2G). Nothing is written or shown to a learner, so turning it on changes no figure anyone sees | 1, 4, 9, 10, 11, 12 and 13 |
| 15 | `flags.league_curriculum_drilldown` | the administrator curriculum drill-down and shape report (section 11.2H). Nothing is written or shown to a learner, so turning it on changes no figure anyone sees | 1, 4, 9, 10 and 11 (it does not need 12 to 14) |
| 16 | `flags.league_curriculum_sufficiency` | the administrator evidence sufficiency, coverage and thresholds (section 11.2I). Nothing is shown to a learner and no scoring figure moves, so turning it on changes no figure anyone sees | 1, 4, 9, 10, 11 and 15 (it does not need 12 to 14) |
| 17 | `flags.league_curriculum_deficiency` | the administrator deficiency detection and recommendations, counts first (section 11.2J). Nothing is assigned, sent or shown to a learner and no scoring figure moves, so turning it on changes no figure anyone sees | 1, 4, 9, 10, 11, 15 and 16 (it does not need 12 to 14) |
| 18 | `flags.league_curriculum_remediation` | Administrator refresh and current counts for remediation cases | 1, 4, 9, 10, 11, 15, 16 and 17 |
| 19 | `flags.league_trophy_cabinet_v1` | the learner trophy cabinet reader (section 11.2O). Read only; nothing is written, shared or shown publicly, so turning it on changes no figure anyone sees | 1 and `flags.league_badge_issuance` (with the flags that one needs) |
| 20 | `flags.league_academic_passport_v1` | the academic passport reader, level and school history and the highest badge per scope (section 11.2P). Read only; nothing is written, shared or shown publicly, so turning it on changes no figure anyone sees | 1 and `flags.league_badge_issuance` (with the flags that one needs) |
| 21 | `flags.league_passport_mastery_v1` | the passport's subject mastery history, official results of finished terms and how each subject went (section 11.2Q). Read only; it reads stored results and writes nothing, but turning it on lets learners and consented guardians see their official results | 1 and 13 (with the flags those need) |
| 22 | `flags.league_passport_activity_v1` | the passport's practice, assignment, competition and mock exam activity per term (section 11.2R). Read only; it shows the learner's own ledger counts, not a score, so turning it on changes no ranking figure | 1 and 4 (with the flags those need) |
| 23 | `flags.league_passport_growth_v1` | the passport's growth section, the stored change in official overall mastery between finished terms (section 11.2S). Read only; it reads stored results and writes nothing, but turning it on lets learners and consented guardians see them | 1 and 13 (with the flags those need) |
| 24 | `flags.league_milestones_v1` | next milestones and locked or achievable badges on the trophy cabinet (section 11.2T). Read only; no ranking figure moves, but turning it on lets learners and consented guardians see their own best official result and, while 18 is on, their open topics | 1, 13 and `flags.league_badge_issuance`; shown on the cabinet screen, so 19 |
| 25 | `flags.league_public_leaderboard_v1` | publication (prepare, approve, publish) and the public readers behind `/league` (section 11.2U). **Turning it on can show learners' names to anyone**: owner decision, see risk R-41 | 1, 13 and `flags.league_ranking_contract` |
| 26 | `flags.league_integrity_v1` | the review queue, holds, review requests and the integrity trail (section 11.2V). It writes only integrity records, but **holds start stopping badge issue and leaderboard approval and publication**, and learners and consented guardians can ask for a review | 1 and 4 |
| 27 | `flags.league_badge_guide_v1` | the "How Q-Badges work" page and its link from the trophy cabinet (section 11.2W). Screens only; no data is read, so turning it on changes no figure | none (the link appears on the cabinet, so 19 to be reachable from there) |
| 28 | `flags.league_badge_issuing_v1` | issuing badges from stored results (section 11.2Y); needs `flags.league_badge_issuance` and the switches before it |
| 29 | `flags.league_onboarding_v1` | the six-step tour and its link on the trophy cabinet (section 11.2Z); screens only |
| 30 | `flags.league_badge_notices_v1` | one notification to the learner per badge issued (section 11.2AA); needs the registry and trophy cabinet switches |
| 31 | `flags.league_badge_verification_v1` | sharing single badges and the public credential check (section 11.2AB); needs the registry and integrity migrations |
| 32 | `flags.league_results_console_v1` | working results out and withdrawing a faulty question from the application (section 11.2AC); needs the scoring results switches |
| 33 | `flags.account_menu_v1` | screens only ("Clean menus"): the side menu groups its links under headings that open and close; League links move into a dropdown behind the person's initials, with Account, Unfinished work, Subscribe, Help (guides and support) and Sign out; adds links to parent learner insights and the published leaderboard (each only while its own switch is on). Changes no rule and no permission |

Later Phase 03 slices will add more `flags.league_scoring_*` flags. **None of these has been switched on in Preview or Production at the time of writing.**

**Added with re-marking, honours and certificates** (all off): turn on the results console and badge issuing first, then `league_remark_v1`, `league_subject_badges_v1` (work finished terms out again to store subjects), `league_hall_of_fame_v1`, `league_special_awards_v1` (then approve each rule), `league_certificates_v1`, `league_learner_insights_v1`, `league_notices_v2`. `league_design_v1` is looks only and may be turned on at any time. The new migrations are `20261219010000` to `20261219050000`, applied in that order.

## 15. Not proven, stated plainly

- The migrations have been run only on isolated PostgreSQL with stand-in tables. The real `qb_submit_attempt`, `qb_save_response`, the real tables and real data have not been exercised (risks R-26, R-27, R-28).
- If the app ever shows a learner fewer questions than `assessment_questions` lists (a random subset, for example), the learner would get zeros for questions they never saw (R-28). The owner check on Preview is in `docs/release/APPLY_LEAGUE.md`.
- Evidence written before the independence capture was on keeps `UNKNOWN`; the ledger is append-only.
- Whether the learner screen lets a learner re-answer after "Check answer" was read, not run.
- The derived times (section 11.6) come from database stamps on stand-in tables; real traffic, the extra work per submission and the real curriculum tree's node types were not exercised (R-30).
- The scoring policy (section 11.2B) was tested with stand-in `curriculum_nodes`, `academic_levels` and `profiles`; the real curriculum tree, and the rule for which topics are required at a level, were not exercised. No policy exists and none is read by anything yet.
- The eligibility rules (section 11.2C) were tested with stand-in tables and the question bank's duplicate groups as stand-ins; the real bank, real enrolments and real evidence were not exercised (R-32). With the defaults no answer counts until independence is recorded or a cut-off date is set.
- Subject mastery and QMI (section 11.2D) were tested with stand-in `curriculum_nodes` and `questions`; the real curriculum tree, the real bank (and so the real quotas) and real evidence were not exercised (R-33). The quota follows the bank at the time of evaluation. With the defaults of 11.2C no answer counts today, so no learner has a mastery or QMI yet. Nothing is stored.
- The other indices (section 11.2E) were tested with stand-in tables. The two evidence lists, the single-level rule for growth and the defaults of OD-26 are policy and judgement, not something the data settles; growth across a change of level is refused because no linking method exists (R-34). With the defaults of 11.2C no assignment answer counts today, so no learner has a QMI or growth yet.
- Stored results (section 11.2F) were tested with stand-in tables. Computing a whole market is a loop over its learners and its cost on real data is unmeasured; the accommodation flag that removes time from the tie-break is not built; an answer with no stored time counts as zero seconds, so on equal value a learner whose answers carry no times ranks before one whose answers are timed, which must be decided before any ranking is published; the ranking is an administrator ordering, not a published ranking (R-35).
- The dry run and the methodology page (section 11.2G) were tested with stand-in tables and component tests. The page was not looked at in a browser, a dry run over a whole market is unmeasured (use a limit on Preview first), and the wording of the methodology was written by the builders and has not been read by the owner or a teacher.
- The curriculum drill-down (section 11.2H) was tested with stand-in `curriculum_nodes`, `questions` and evidence: the real tree (how deep it is, how many indicators exist, how many have bank questions) was **not** looked at, so the real drill-down may show mostly nodes with no evidence. No page exists, and nothing was looked at in a browser. The links table is empty, so shared questions were tested only with rows inserted by the test. The cost for a whole market is unmeasured.
- Evidence sufficiency (section 11.2I) was tested with the same stand-in curriculum and evidence. The default numbers (3 questions, 2 days, 80 per cent) are **proposals**: nobody has measured how many answers a real indicator has, so on the real bank most indicators may be `INSUFFICIENT_EVIDENCE` and a state may say little. Days are UTC days, so an evening answer in Ghana and a morning answer may fall on the same or different days from what a teacher expects (Ghana is UTC all year). No page exists, and nothing was looked at in a browser.
- Deficiency detection (section 11.2J) was tested with the same stand-in curriculum, bank and evidence. Whether 50 per cent is the right line, and whether a real bank can serve most nodes, is unknown; the cost of the counts call over a whole market is unmeasured. A deficiency is a statement about evidence and practice, not about a child, and no page or wording for a learner, teacher or parent exists. Nothing was looked at in a browser.
- Remediation was exercised with stand-in targets and ledger evidence. Real assignment coverage, cohort performance, hosted access and browser presentation remain unverified.
- The trophy cabinet (section 11.2O) was tested with stand-in badge tables. Its screens (`/student/trophies`, `/parent/trophies`) were tested by static rendering only and never opened in a browser; sharing, verification and notifications are later Phase 10 slices.
- The academic passport (section 11.2P) was tested with stand-in accounts, schools and badge tables and no browser; the real enrolment ledger comes from the hierarchy migration, but the real badge registry was not run together with it in one database. The two screens are statically rendered in tests only and were not opened in a browser, and the rest of the passport (mastery history, activity, growth, coverage, interventions, historical rankings) is not built.
- The subject mastery history (section 11.2Q) was tested with a stand-in `index_results` table (the columns it reads, no append-only trigger); the real table has its own test, but the two were not run together in one database, and the screen was not opened in a browser. Whether results should be released to learners at the end of a term is an owner decision this slice does not make: the flag is the switch.
- The passport activity (section 11.2R) was tested with stand-in ledger and status tables (the columns it reads, no append-only triggers); the real ledger and its adapters have their own tests, and the screen was not opened in a browser. Leaving flagged and excluded rows out silently is a default taken here, not an owner decision.
- The passport growth section (section 11.2S) was tested with a stand-in `index_results` table (the columns it reads, no append-only trigger); the real table has its own test, but the two were not run together in one database, and the screen was not opened in a browser. Releasing results to learners is an owner decision this slice does not make: the flag is the switch.
- Milestones (section 11.2T) were tested with the real hierarchy and badge registry migrations but stand-in stored results, curriculum nodes and remediation events; the screen was statically rendered only and not opened in a browser. A personal best compares official results that may come from different policy versions, and a learner may be told a badge is achievable although their class is too small for one to be issued.
- The published leaderboard (section 11.2U) had only a text test of its migration until slice 11.2X, whose test runs `league_publication_prepare`, approve, publish and `league_public_leaderboard` on isolated PostgreSQL with stand-in tables; `league_public_my_rank` is still not run by any test. The `/league` page is tested by static rendering and plain function tests; its loading, filtering and back-button behaviour were not exercised and it was not opened in a browser. Nothing has been published anywhere.
- Integrity and disputes (section 11.2V) were tested with the real League migrations over stand-in application tables. Nothing was run on Preview or Production or looked at in a browser; the three screens were tested by static rendering only; a hold placed at the same moment as a badge is issued was not tested. While testing, `league_badge_issue` was found to fail on default PostgreSQL (`column reference "scope" is ambiguous` in `league_badge_qualify_preview`); migration `20261213010000` fixes it.
- Badge issuing after that fix was run on isolated PostgreSQL with stand-in application tables, not on Preview or Production, and issues a badge only once the fix is applied there. The screen of section 11.2Y issues from stored results. The older `league_badge_issue` still takes the rank and cohort size from its caller and an administrator can still call it directly.
- Badge issuing from stored results (section 11.2Y) was tested with stand-in accounts, classes and results written straight into the tables; its cost for a whole country is unmeasured, nothing was run on Preview or Production and the screen was not tried with real data.
- The badge guide (section 11.2W) was statically rendered in tests only and not opened in a browser; its wording was written by the builder and has not been read by the owner, a teacher or a child. The artwork is still the design preview, which draws the Elite stars but not the exact rank number.
- The publication screen (section 11.2X) was tested by static rendering and was not opened in a browser. Its database test runs the real hierarchy, publication and read migrations, but with stand-in accounts, consent, policy and result tables; nothing was run on Preview or Production.
- No published score, cohort ranking, badge or learner screen exists yet. Cohorts and publication are Phase 05.

**Re-marking, honours, certificates and the design:** tested on an isolated database and by static rendering only. Not run on Preview or Production. Certificates have not been printed and the QR code has not been scanned from paper.

## 16. Keeping this guide true (rule for every contributor)

A pull request that changes **any** rule, table, column, function, flag, formula or parameter described here must, in the same pull request:

1. update the section it changes, and its status label (OPEN, SPECIFIED, BUILT);
2. update the sample records of section 12 if the change alters them, by regenerating them from the test (`GUIDE_DUMP`), never by hand;
3. add a row to the change log below;
4. say in the pull request description which sections of this guide changed.

A new slice that adds a table must list it with its columns, constraints, who writes it and who can read it. A new formula must be written here **before** it is built, with a worked numeric example that its test reproduces.

## 17. Change log of this guide

| Date | Pull request | Change |
|---|---|---|
| 2026-12-04 | this document | First version: Phases 01 and 02 (slices A to F), Phase 03 slice G0, and the specified formulas of Phase 03 (`PHASE_03_SCOPE.md` 5A) with worked records from `league-algorithm-guide-sql.test.ts` |
| 2026-12-04 | slice G (descriptive metrics) | Section 11.1 now BUILT with its definitions and limits; flag `flags.league_scoring_descriptive` in section 14; defaults OD-21 in section 13; sample records 12.6A from the test |
| 2026-12-05 | slice G1 (time to finish) | Section 11.6 now BUILT with its rules, limits and the confirmed formula 5A.4; flag `flags.league_time_to_finish` in section 14; defaults OD-22 in section 13; sample records 12.6B from the test; section 15 updated |
| 2026-12-05 | slice H (scoring policy tables) | New section 11.2B BUILT (parameters, quota formula, approval by two administrators, immutability, fingerprint, effective dates); 11.9 updated; OD-18 confirmed and OD-23 added in section 13; flag `flags.league_scoring_policy` in section 14; sample records 12.6C from the test; sections 2 and 15 updated |
| 2026-12-05 | slice I (which evidence counts) | New section 11.2C BUILT (four policy parameters, the eight reasons in order, the repeat rule with its formula, scope, who can read it); 11.2 steps 1 and 2 point to it; OD-07, OD-15 and OD-16 confirmed and OD-24 added in section 13; flag `flags.league_scoring_eligibility` in section 14; sample records 12.6D from the test; sections 2, 9, 11.9 and 15 updated |
| 2026-12-05 | slice J (sample, subject mastery and QMI) | New section 11.2D BUILT (blueprint and quota, sample, accuracy and coverage, QMI, time re-clamp, the 5A.5 fixture, limits); 11.2 steps 3 and 4, 11.3, 11.4 and 11.5 updated; OD-25 added and OD-19 and OD-20 updated in section 13; flag `flags.league_scoring_mastery` in section 14; sample records 12.6E from the test; sections 2 and 15 updated |
| 2026-12-05 | slices K and L (indices and stored results) | New sections 11.2E (QPI, QCI, QCOI and QGI, two new policy parameters, the refusals of growth) and 11.2F (the `index_results` table, revisions with a reason, the ranking keys, verify) BUILT; 11.5, 11.7, 11.8 and 11.9 updated; OD-26 and OD-27 added in section 13; flags 12 and 13 in section 14; sample records 12.6F from the test; sections 2 and 15 updated |
| 2026-12-05 | slice M (scoring dry run and methodology page) | New section 11.2G BUILT (the counts-only dry run, its rules, the methodology generator); 11.9 updated; OD-28 added in section 13; flag 14 in section 14; one guarantee in section 2; sample records 12.6G from the test; section 15 updated |
| 2026-12-05 | Phase 04 slice N (curriculum drill-down) | New section 11.2H BUILT (one level at a time, reconciliation, the sample beside the eligible, no evidence is not zero, shared questions, the shape report); OD-30 added in section 13; flag 15 in section 14; one guarantee in section 2; sample records 12.6H from the test; section 15 updated |
| 2026-12-05 | Phase 04 slice O (evidence sufficiency) | New section 11.2I BUILT (the three states, the thresholds as an append-only versioned setting, coverage per node); OD-29 added in section 13 as built as proposed; flag 16 in section 14; one guarantee in section 2; sample records 12.6I from the test; section 15 updated |
| 2026-12-06 | Phase 04 slice P (deficiency detection and recommendations) | New section 11.2J BUILT (deficiency versus gap in evidence, the recommendation as a fixed object, the counts-only view); flag 17 in section 14; one guarantee in section 2; sample records 12.6J from the test; section 15 updated |
| 2026-12-06 | Phase 04 slice Q | Added assignment-aware transitions, append-only guarantee, flag 18, generated records 12.6K and hosted limits |
| 2026-12-09 | Phase 10 slice A (trophy cabinet) | New section 11.2O BUILT (the cabinet reader, who can read it, the four states with a worked example); flag 19 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-09 | Phase 10 slice B (trophy cabinet screens) | Section 11.2O gains one sentence naming the two screens, and section 15 is updated. No rule, flag or figure changed; sample records of section 12 unchanged |
| 2026-12-09 | Phase 10 slice C (academic passport, first part) | New section 11.2P BUILT (levels history, highest finalized badge per scope, who can read it, a worked example); flag 20 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-09 | Phase 10 slice D (academic passport screens) | Section 11.2P gains one sentence naming the two screens, and section 15 is updated. No rule, flag or figure changed; sample records of section 12 unchanged |
| 2026-12-09 | Phase 10 slice E (passport subject mastery history) | New section 11.2Q BUILT (which stored result counts, closed periods only, per-subject figures, who can read it, a worked example); flag 21 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-09 | Phase 10 slice F (passport practice and competition activity) | New section 11.2R BUILT (streams, per-term counts, accuracy as a record, review state hidden, a worked example); flag 22 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-09 | Phase 10 slice G (passport growth section) | New section 11.2S BUILT (which stored result counts, closed terms only, the change and both figures as stored, a worked example); flag 23 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-09 | Migration status (docs only) | No rule, table, flag or figure changed. The migration register now records that every League migration is applied on Preview and Production (fingerprint ok); sample records of section 12 unchanged |
| 2026-12-10 | Phase 10 slice H (next milestones) | New section 11.2T BUILT (badge states and lock reasons, milestone order and bands, no live rank, a worked example); OD-31 in section 13; flag 24 in section 14; one guarantee in section 2; section 15 updated. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-10 | Public leaderboard pages | New section 11.2U BUILT (what a published board holds, who may be on it, what `/league` shows); one guarantee in section 2; flag 25 added to section 14 (it existed but was not listed); section 15 updated. No rule, table or function changed; sample records of section 12 unchanged |
| 2026-12-12 | Phase 11 (integrity and disputes, migration M9) | New section 11.2V BUILT (flags, queue, what a hold blocks, review requests, trail, a worked example); section 8 now points to it; one guarantee in section 2; flag 26 in section 14; OD-32 in section 13; section 15 updated, including the badge issue defect found. Sample records of section 12 unchanged: no ledger, scoring or ranking rule moved |
| 2026-12-10 | Phase 10 slice I (badge guide page) | New section 11.2W BUILT (a fixed explainer, no rule or data); flag 27 in section 14; section 15 updated. No rule, table or figure changed; sample records of section 12 unchanged |
| 2026-12-12 | Phase 11 screens | Section 11.2V names the administrator, learner and parent screens; section 15 updated. No rule, table, flag or figure changed; sample records of section 12 unchanged |
| 2026-12-10 | Publication admin screen | New section 11.2X BUILT (the screen, two administrator reads, no second-person rule); one guarantee in section 2; section 15 updated. No scoring or ranking rule and no flag changed; sample records of section 12 unchanged |
| 2026-12-10 | Badge issue fix (migration `20261213010000`) | `league_badge_qualify_preview` could not run (a variable named like a column); only the variable is renamed. Section 15 updated. No rule, table, flag or figure changed; sample records of section 12 unchanged |
| 2026-12-10 | Badge issuing screen (migration `20261214010000`) | New section 11.2Y BUILT; flag row 28; section 15 updated. No figure or ranking key changed; sample records of section 12 unchanged |
| 2026-12-10 | Publication safeguards (migration `20261215010000`) | Sections 11.2U, 11.2X and 15: shortened names for everyone, re-check at read time, take-down, revoke from the registry. No figure or ranking key changed; sample records of section 12 unchanged |
| 2026-12-10 | Learner tour | New section 11.2Z BUILT; flag row 29. No rule, figure or data changed |
| 2026-12-10 | Badge notices (migration `20261216010000`) | New section 11.2AA BUILT; flag row 30. No figure or ranking rule changed |
| 2026-12-10 | Badge sharing and checking (migration `20261217010000`) | New section 11.2AB BUILT; flag row 31. No figure or ranking rule changed |
| 2026-12-10 | Results console (migration `20261218010000`) | New section 11.2AC BUILT; flag row 32. No scoring rule changed; sample records of section 12 unchanged |
| 2026-12-10 | Clean menus: grouped side menu and account menu (screens only, no migration) | Flag row 33. No scoring rule changed; sample records of section 12 unchanged |
