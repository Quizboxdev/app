# Phase 05 scope: ranking and institutional aggregation

This is the Phase 05 design contract. It follows the merged Phase 03 result readers and Phase 04 evidence/remediation readers. It does not publish a board, change a score, enable a flag or apply a migration.

## 1. Required outcome

Produce defensible, transparent and reproducible individual and institutional rankings for a market and reporting period. Every result must identify its scoring-policy version, cohort, eligibility decision, participation denominator and ranking revision. Historical periods remain isolated and incomparable curricula are never combined.

## 2. What already exists

- Stored index results are immutable revisions and retain their input fingerprint and policy version.
- The existing result reader exposes QMI, QPI, QCI, QCOI and QGI without publishing them.
- Eligibility, evidence sufficiency, deficiency and assignment-aware remediation are separate guarded readers.
- The owner decision C-14 permits first name plus initial only for a minor when parent or current-school teacher consent exists. OD-13 still defines withdrawal, independent learners, school display and age details.
- OD-14 recommends a minimum cohort of 10 learners with enough evidence. It is not a public-board authorization.

## 3. Proposed slices

### R: ranking contract and tie semantics

Define the ranking key for each stored index, precision and shared-rank behavior. The existing defaults remain the starting point: higher value first, then lower counted seconds, then earlier completion, with equivalent values sharing a rank. Time is never used as a tie-break for a learner with an approved accommodation. A rank must be reproducible from the stored result revision and never recomputed from live browser data.

### S: eligible individual board reader

Add an administrator-only, counts-first reader for one market, level, subject and reporting period. It returns only eligible stored results, qualification status and privacy-safe display identity. It must refuse mixed policy versions, mixed periods and cross-market curricula. The flag is default-off and the reader writes nothing.

### T: institutional aggregation

Aggregate eligible learners by region, school and class section without rewarding enrolment volume alone. The denominator is verified eligible learners, not total enrolment. School A (400/500 at 82%) must rank below School B (80/100 at 89%); School C (20/300 at 96%) is provisional when it fails the configured participation threshold. Every aggregate includes numerator, denominator, coverage and qualification status.

### U: publication and privacy gate

Keep administrator preview separate from any learner, teacher, parent or public board. Apply the owner-approved cohort threshold, consent and withdrawal rules, independent-learner handling, age rule and school-display rule before a public reader is designed. No badge, certificate, notification or public URL is emitted by Phase 05 until those decisions and legal review are complete.

## 4. Acceptance tests

- Market rankings reconcile exactly with the eligible cohort.
- Regional rankings use the selected market and region.
- School rankings respect academic level and class sections are not treated as grades.
- Subject rankings exclude unrelated subjects.
- Tied learners receive equivalent ranks under the approved precision.
- Small cohorts receive the configured qualification status and are not exposed publicly when below the threshold.
- Larger schools are not rewarded merely for enrolment volume.
- Participation coverage uses the verified denominator.
- Current and historical periods remain isolated.
- Cross-market incomparable curricula are refused.
- A stored revision remains reproducible after later bank, curriculum or ledger changes.
- The default-off flag leaves all existing screens and readers unchanged.

## 5. Owner gates before implementation

1. Confirm OD-13(a-f), especially who records consent, withdrawal timing, independent learners and whether a school may accompany a minor's name.
2. Confirm OD-14's minimum cohort and the exact provisional label.
3. Confirm R-35's no-time tie rule for accommodated learners and the precision at which values tie.
4. Approve whether Phase 05 begins with administrator preview only or includes a signed-in school/class board.
5. Run one stored-result verification and a bounded aggregation timing check on Preview. No Production data access is required from the agent.

## 6. Explicit exclusions

No public leaderboard, learner-facing ranking, badge issuance, certificate issuance, ranking notifications, live refresh job, cross-market normalization, accommodation policy invention, or Production/Preview database change is included in this scope note.

## 7. Bundled administrator delivery

The first implementation package combines the eligible individual preview (slice S) with institutional aggregation (slice T) so administrators can inspect one period coherently. The new reader groups verified eligible learners by region, school or class, reports the participant denominator and coverage, labels cohorts below the proposed minimums as `PROVISIONAL`, and caps returned rows. It is behind `flags.league_institutional_aggregation`, remains non-public and writes nothing. The minimum cohort of 10 and participation coverage of 50 per cent are preview labels only until the owner confirms OD-14 and the publication rules in section 5.
