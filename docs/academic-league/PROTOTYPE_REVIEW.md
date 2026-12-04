# Prototype review: QuizBox Academic League design prototype

**Source:** `QuizBox_Academic_League_Prototype` export (outside the repository), 16 artboards (`*.dc.html`), `canvas.json`, and a `_runtime/` folder. The export is a design prototype, not application code.
**Method:** each artboard's static markup was read and its visible text, data bindings and styles summarised. The artboards are templates (`{{field}}` placeholders bound at runtime), so **no artboard was rendered or screenshotted in this phase**. The companion document "Visual Product Outlook" (.docx) was only partly read: sections after 08 are unread because of a text-encoding failure in the extraction script. Treat this review as a first pass, not as design sign-off.

## 1. Artboards and what each demonstrates

| Artboard | Demonstrates | Maps to |
|---|---|---|
| `Main` | National leaderboard shell: filters (ranking type, region, level, subject), eligible cohort, rows | QBL-05, Phase 08 |
| `Mobile` | Mobile leaderboard: Ghana, National, Basic 8, Term 1; tabs Mastery / Practice / Competition / Rising Stars / Curriculum; Elite 10, Top 20/30/40 chips; cohort size and refresh time | Phase 08 |
| `WhyRanked` | Rank explanation (Rank 34 of 4,250), neighbours, gap to next ring colour, ties share a rank, methodology version, dispute link | QBL-05, 15 |
| `Drilldown` | Roll-up from attempts to indicators, standards, sub-strands, strands, subjects, overall index; "every number can be opened" | QBL-04, Phase 04 |
| `Heatmap` | Subject by strand heatmap; each cell shows score, band name, icon and evidence status; grey striped = not assessed | QBL-04 |
| `Teacher` | Class dashboard: proficient-or-above share, class mastery on component, "not-assessed learners are excluded, never counted as zero", needing support below 54% | QBL-11 |
| `Parent` | Child's QMI, plain-language summary, rank among eligible participants with cohort size, weekly and monthly summaries, print or download | QBL-10 |
| `School` | School ranking with a sample-size and coverage gate; Schools A, B, C fixture (A: 400 of 500 correct, 80.0% raw, 82% adjusted; B and C shown in the artboard) | QBL-06, 12 |
| `Cabinet` | Trophy cabinet, passport, Hall of Fame; shared page shows only badge, claim, level, subject, term and cohort size | QBL-09, 13 |
| `Credentials` | Public verification page (approved fields only; never name, photo, school, date of birth, contact, scores); notification centre | QBL-16, 14 |
| `Explainer` | Six-step "How Q-Badges work" onboarding and a quick-reference of rank bands | QBL-14 |
| `Admin` | Policy and operations: versioned policies with effective dates and approvals, "admins never edit a score directly", snapshot publishing, audit trail | QBL-17, 18 |
| `Badges` | Badge matrix: one component, 16 configurations (4 materials × 4 rank bands) | QBL-07 |
| `BadgeStates` | Elite 10 (three stars for 1, two for 2, one for 3, numbered 4 to 10), live versus permanent badges, tie rules, size rules | QBL-07, 08 |
| `States` | Loading, empty, error and evidence-label states; "errors never imply the learner lost a rank or badge" | All UI phases |
| `QBadge` | The reusable badge component | QBL-07 |

## 2. Rules the prototype encodes (to be confirmed against the plan, not assumed)

- **Material shows scope** (Bronze Q = class, Silver Q = same-level school, Gold Q = national subject, Diamond Q = national overall mastery). **The ring shows the rank band**, filling cumulatively: ranks 1 to 10 all four colours; 11 to 20 red, yellow, green; 21 to 30 red and yellow; 31 to 40 red; 41 and below contender with no ring colour. **This matches the plan's rank-band table** (Q-Contender, Q-40 Challenger, Q-30 Achiever, Q-20 Excellence, then Elite 10). It is a separate axis from the mastery bands (80, 68, 54, 40), which colour heatmap cells and classify mastery, not rank.
- Ties share a rank, then a tie-break order is applied for display.
- Live badges follow rank; permanent badges require a finalised snapshot.
- Not-assessed is shown as grey striped and is never zero.
- Small samples cannot top a school table on their own.
- Shared and public pages expose only approved fields.

## 3. Differences between the prototype and the real product

| Item | Prototype | Repository | Action |
|---|---|---|---|
| Font | Lato (Google Fonts) | Sora (display), DM Sans (body), self-hosted | Re-skin to repository tokens; owner decides (OD-03) |
| Logo and colours | Declared placeholders | Approved assets in `public/brand/` | Use approved assets only |
| Level names | "Basic 8", "Basic 8A" | Codes `B7`, `B8`, `B9`, `SHS1` to `SHS3` | Owner decision (OD-02) |
| Navigation | Home, Practise, Assignments, League, Challenges, Progress, Marketplace, Account | Role-based `AppShell` navigation | Fit into existing shell and routes; confirm in Phase 08 |
| Mastery bands | 80/68/54/40 style bands and "below 54% needs support" | Existing code uses 85/68/40 (three vocabularies) | OD-01 |
| Filters | Region, level, subject; "more in the product" (district, school, section, year, term, competition, period) | Region and district are free text | Needs QBL-01 first |
| Data | Synthetic; some labels `{{placeholder}}` | n/a | No prototype data enters the repository |
| Runtime | Prototype's own `_runtime` React copy | Next.js 15 / React 19 | Do not import prototype code; rebuild as components |

## 4. What was not verified

- No artboard was rendered; layout, colour contrast and responsive behaviour are unassessed.
- Interactions (filters, tabs, drill-down) were not exercised.
- `canvas.json` notes and shapes were not reviewed for annotations.
- The Visual Product Outlook document is incompletely read.
- Accessibility claims in the prototype ("never depends on colour alone") are the prototype's own statements, not checked here.
