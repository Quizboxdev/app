# Risk register

Likelihood (L) and impact (I): H, M, L. Raised 2026-12-03 from the Phase 00 audit; none has been mitigated yet.

| ID | Risk | L | I | Mitigation | Phase | Trigger or owner |
|---|---|---|---|---|---|---|
| R-01 | **Migration chain does not recreate the schema** (audit 4.4); League migrations tested only against stand-ins could fail on Preview or Production | H | H | Obtain real definitions (D-01) first; add a test that fails on references to uncreated tables; apply to Preview first | 01 | Owner |
| R-02 | **Rankings built on hard-coded or missing evidence fields** (`hint_used`, `attempt_number`) misstate independence; historic rows cannot be corrected | H | H | Fix the writer going forward; classify historic rows as "unknown independence" and exclude them from fields that need it; document | 02 | Agent |
| R-03 | **Four competition engines with different identity and scoring** produce inconsistent evidence when merged | H | H | Per-source adapters into the ledger with an explicit "evidence quality" attribute; reconcile totals per source before enabling | 02 | Agent |
| R-04 | **Wrong or unvalidated weights and thresholds** harm learners or schools reputationally (plan §2, §8.4) | M | H | Versioned policy; dry-run simulation; academic validation panel; no official terminology until verified | 03, 13 | Owner |
| R-05 | **Ranking minors** exposes children and breaches consent or data-protection duties | M | H | Alias-only public display, consent gates, school and parent controls, no public school-and-name combination for minors; legal review | 05, 08, 11 | Owner (D-08) |
| R-06 | **Small-sample and small-school distortion** (a school with 3 learners topping a table) | H | M | Minimum evidence and cohort-size rules; "insufficient evidence" state; confidence display | 03, 05 | Agent |
| R-07 | **Rank reproducibility fails** because evidence is edited, re-scored or deleted after a snapshot | M | H | Immutable snapshots with evidence references and policy version; reconciliation job; erasure handled by tombstoning, not deletion | 05 | Agent |
| R-08 | **Regional isolation** is impossible while region and district are free text | H | M | Region and district entities and a mapping of existing text values, reviewed by the owner | 01 | Agent plus owner |
| R-09 | **Performance of rankings at national scale** (aggregation on every page load) | M | H | Snapshot tables and incremental refresh; indexes; load test with synthetic data before any activation | 05, 12 | Agent |
| R-10 | **Breaking live competition features** while integrating them | M | H | Additive only; all League behaviour behind `flags.*` defaulting off; tests prove unchanged behaviour when off (`AGENTS.md` §6) | All | Agent |
| R-11 | **Scope**: plan covers 15 phases and 18 modules; one very large PR would be unreviewable | H | M | One topic per PR (`AGENTS.md` §2); each phase split into slices; gate list per slice | All | Agent |
| R-12 | **Baseline `check` may be red on `main`** (the date-bound heartbeat test, R-13; the release-kit failure is a Windows line-ending artifact only), so CI may not protect the League. CI status not inspected | H | M | Decide D-11 before the first League PR; keep failures documented rather than hidden | 00/01 | Owner |
| R-13 | **Time-dependent test**: the learning-heartbeat test uses fixed dates (`2026-11-29` to `2026-12-01`) against `now()`, so it fails once the calendar moves on. Likely, not proven | H | L | Make the window relative to the test clock; separate small PR | 01 | Agent |
| R-14 | **Prototype fidelity versus real brand**: placeholder colours, fonts and "Basic n" labels shipped by mistake | M | M | Token-driven build, brand review gate in Phase 06, copy review | 06 | Owner |
| R-15 | **Accessibility failures** (colour-only rank bands, badge contrast) | M | M | Band colours always paired with text and shape; automated axe checks; manual keyboard review | 06, 08 | Agent |
| R-16 | **Gaming and integrity abuse** (repeat farming, collusion, device sharing) once rankings carry status | M | H | Eligibility rules, rate and pattern checks, integrity review queue, holds before publication | 11 | Agent |
| R-17 | **Credential forgery or leakage** through the public verification page | L | H | Unguessable codes, verify-only responses, rate limiting, revoke path (pattern exists in inter-school certificates) | 07 | Agent |
| R-18 | **Data profiling cannot be done by the agent** (no Production access), so data-quality assumptions stay unmeasured until the owner runs the SQL pack | H | M | `DATA_AVAILABILITY_ASSESSMENT.md`; phase gates require its results before Phase 02 design is frozen | 02 | Owner |
| R-19 | **Documentation drift**: older audit docs (`docs/architecture`, `docs/audit`) disagree with the repository | M | L | Treat `docs/academic-league/` as authoritative for the League; refresh on each phase | All | Agent |
| R-20 | **Non-calendar migration prefixes** break tooling or ordering assumptions | L | M | Use real timestamps for new migrations; do not rename existing ones | All | Agent |
