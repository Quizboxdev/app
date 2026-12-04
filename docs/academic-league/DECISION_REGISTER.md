# Decision register

Two parts: decisions the **owner must make** before the phases that need them (OD), and discretionary choices **made during Phase 00** (C) that the owner can overrule.

## Part A. Open owner decisions

| ID | Decision | Why it matters | Needed by | Recommendation |
|---|---|---|---|---|
| OD-01 | **Mastery band cut-offs and names.** Plan: 80, 68, 54, 40 (six states incl. grey). Existing code: 85, 68, 40 in three places | Changes every label and colour; plan says verify against authoritative curriculum guidance before using official terms | Phase 03 | Adopt the plan's bands for League surfaces only; keep existing labels in practice screens; add a conversion note; confirm with the curriculum lead |
| OD-02 | **Level naming** in the UI: "Basic 7 to 9" (prototype) versus "JHS 1 to 3" and codes `B7` to `B9`, `SHS1` to `SHS3` | Public-facing copy and filters | Phase 06 | Keep codes in the database; choose one display label set app-wide |
| OD-03 | **Brand and typography** for League screens: repository tokens and fonts (Sora, DM Sans) or the prototype's placeholder (Lato). Supply or approve Q-Badge artwork | Visual identity, asset licensing | Phase 06 | Repository tokens; badge artwork created in Phase 06 for owner approval |
| OD-04 | **Pull request strategy**: many small PRs per phase (`AGENTS.md`) versus one long-lived programme branch | Review load and risk | Phase 01 | Many small PRs, each behind a flag |
| OD-05 | **Schema placement** for new League tables: `public` (exposed to the Data API, RLS-protected) or a new private schema `quizbox_league` reached only through `SECURITY DEFINER` functions (as competition and inter-school do) | Security posture and consistency | Phase 01 | Private schema plus RPCs for ledger, policy and snapshots; `public` only for read views the UI needs |
| OD-06 | **Region and district**: create entities and map existing free text, owner reviews the mapping | Regional ranking and isolation | Phase 01 | Create `region` and `district` reference tables seeded from `school_directory` normalised keys |
| OD-07 | **Which evidence counts for ranking**: practice only, assessments only, competitions, or all with weights; treatment of self-selected practice | Fairness and gaming risk (R-16) | Phase 02 | Ranking on controlled assessment evidence; practice contributes to mastery with lower evidence weight; policy-versioned |
| OD-08 | **Identity on boards**: alias only, first name plus initial (current convention), or full name with school consent. Consent model for minors | Child safety, legal | Phase 05 | Alias only for minors; opt-in beyond that; legal review (D-08) |
| OD-09 | **Data profiling** access: who runs the SQL pack, on which copy | Unlocks Phase 02 design | Phase 02 | Owner runs on a Preview copy; aggregate output only |
| OD-10 | **Baseline failures**: authorise small fix PRs for the two failing tests, or accept them | Restores the `check` gate | Before first League PR | Fix both (small, unrelated PRs) |
| OD-11 | **Scheduled-UX port**: push `feat/scheduled-ux-layer` and open a PR | Dashboards reuse its primitives | Phase 04 | Yes, as its own small PR |
| OD-12 | **New tooling**: Playwright and axe for end-to-end and accessibility tests; k6 (or equivalent) for load | Plan §22 | Phase 08 | Approve Playwright and axe as dev dependencies; load tool run outside the repository |

## Part B. Choices made in Phase 00 (IDs C-nn, to avoid clashing with dependency IDs D-nn)

| ID | Choice | Reason | Reversible? |
|---|---|---|---|
| C-01 | Phase 00 changes **documentation only**: no code, no migration, no flag | Plan gate: no significant schema change before the audit is complete | Yes |
| C-02 | Docs live in `docs/academic-league/`, branch `claude/academic-league-phase00` | `AGENTS.md` §2 branch naming; plan §24 documentation set | Yes |
| C-03 | Audit base is a fresh `origin/main` worktree, not the owner's working folder | `AGENTS.md` §1 (clean clone); working folder holds untracked content and an old branch | Yes |
| C-04 | The production database is **not** touched; data quality is delegated to an owner-run SQL pack | `AGENTS.md` §7 | n/a |
| C-05 | Static schema analysis is reported as "as declared in migrations" and RLS is **not** reported from it | Scanner cannot read `execute format(...)` loops; reported figure would be false | n/a |
| C-06 | Prototype treated as design reference only; no prototype code or data imported | Placeholder brand and a different runtime | Yes |
| C-07 | The prototype's rank bands were taken as consistent with the plan (checked against plan lines for Q-40, Q-30, Q-20) | Direct comparison | Yes |
| C-08 | No change was made to the existing `mastery_records` formula or labels | Out of scope; must be kept separate from QMI | Yes |
| C-10 | Phase 01 started although OD-04, OD-05, OD-06 and D-01 were still open: recommended defaults were used (private schema, region and district entities, small PRs) and recorded as assumptions A-1 to A-7 in `PHASE_01_DESIGN.md`; nothing was applied to any environment | Owner asked to start Phase 01 | Yes, before the migration is applied |
| C-11 | Backfilled enrolments are always RECONSTRUCTED, never VERIFIED, even when the learner is an active student member of the school: the dates (and sometimes the school) are inferred. A person who confirms a row ends it as CORRECTION and enters it again as VERIFIED | Plan: an unproven link must not be presented as proven; history is never edited | Yes, before the backfill is applied |
| C-12 | Enrolments are kept in step by deferred triggers on the existing tables, not by editing the existing writer functions (about ten functions write class memberships; none writes `student_level_history`, so there is no promotion function to extend). The sync can never break the write it follows. A change takes effect today, or the day after the current row started if it started today. A learner's enrolments are deleted only with the learner's account | Keeps the existing flows untouched and the change reversible with one flag; the account rule exists because the app deletes half-created accounts | Yes, before the sync flag is turned on |
| C-13 | School staff use the slice A write functions unchanged; the only addition is two read functions. A batch is run as one database call per learner, not one big transaction, and the screen reports each failure by name. The roster shows a learner enrolled at another school as "elsewhere" with no detail, so one school never sees where a learner goes. The screens live at `/league/roster`, outside `/school` and `/teacher`, because the people who may use them are decided by the database (verified school staff or an administrator), not by profile role | Plan: small reviewable slices; privacy between schools; a partial result must never be hidden | Yes, before the screens are shown to staff |
| C-09 | Findings are tagged verified or inferred; unread material (docx sections after 08, artboard rendering) is listed as unread | Plan §22 and §25: no unsupported completion claims | n/a |
