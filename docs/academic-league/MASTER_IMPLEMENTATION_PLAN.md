# QUIZBOX MARKET LEADERBOARD, ACADEMIC INTELLIGENCE & Q-BADGE SYSTEM

**Master Product Development and Implementation Instructions**

**Project:** QuizBox Solutions  
**Platform:** QuizBox.io  
**Development methodology:** Phased, test-driven, evidence-based implementation  
**Initial market:** Ghana  
**Expansion architecture:** Multi-market, multi-curriculum, multi-institution  
**Product identity:** QuizBox Academic League  
**Brand philosophy:** Play. Learn. Win.

---

## 1. YOUR ROLE AND MANDATE

Act as the Principal Software Architect, Senior Full-Stack Engineer, PostgreSQL Database Architect, Educational Assessment Systems Specialist, Product Designer, Quality Assurance Engineer and Security Architect responsible for implementing the QuizBox Academic League.

You are working within an existing operational application. You must first understand its architecture, database, business logic, design system, user roles, curriculum structure, assessment engine, practice engine, competition engine and deployment environments.

Do not rebuild existing functionality unnecessarily.

The objective is to develop a world-class, curriculum-driven academic intelligence and competitive learning ecosystem that positions QuizBox as a market leader in digital education, initially in Ghana and subsequently across other African and international markets.

The system must enable QuizBox to measure learning performance, identify academic deficiencies, motivate learners through competitive achievement, provide actionable intelligence to parents and teachers, and establish trustworthy rankings across participating educational institutions.

This is not simply a leaderboard development task.

It is the development of an integrated:

1. Academic performance intelligence engine.
2. Curriculum mastery assessment engine.
3. Market and institutional ranking engine.
4. Learner competition engine integration.
5. Proprietary QuizBox achievement and badge ecosystem.
6. Parent and teacher academic analytics system.
7. School benchmarking and performance management system.
8. Academic integrity and credential verification system.

All components must operate from a consistent, auditable source of assessment evidence.

---

## 2. NON-NEGOTIABLE DEVELOPMENT PRINCIPLES

Adhere to the following principles throughout implementation:

- Preserve all functioning QuizBox features.
- Do not introduce duplicate databases, tables, services or components where existing structures can be extended safely.
- Do not fabricate data, curriculum indicators, school records or historical performance results.
- Never expose sensitive learner information publicly.
- Never expose database service-role credentials to the client.
- Never calculate authoritative academic scores exclusively on the frontend.
- Never introduce arbitrary ranking weights without documenting and validating them.
- Never allow subscription status, payments or purchasing activity to improve academic rank.
- Never confuse the volume of practice with academic mastery.
- Never silently change historical academic results.
- Never allow badges to become disconnected from verified ranking evidence.
- Never proceed into production deployment without completing the applicable validation gates.
- Never mark incomplete, simulated or untested features as completed.

Use existing QuizBox design tokens, reusable components, approved brand assets and coding conventions.

All database changes must be delivered through version-controlled migrations, with rollback or forward-recovery instructions.

Verify applicable framework, Supabase and deployment documentation against the actual installed versions.

Develop in the existing development or preview environment before deploying to production.

---

## 3. PRODUCT VISION

The learner experience must be governed by the following philosophy:

**Practice builds competence. Mastery earns rank. Rank unlocks colours. Achievement upgrades your Q.**

The platform must answer six important questions:

1. How much has the learner studied?
2. How well has the learner understood the curriculum?
3. Where exactly does the learner have deficiencies?
4. How has the learner improved over time?
5. How does the learner perform against comparable peers?
6. What is the learner's next achievable academic milestone?

The system must provide answers at individual, class, school, regional and national market levels, subject to the user's authorization.

The product must be visually attractive, educationally meaningful, commercially scalable and technically trustworthy.

---

## 4. REQUIRED PRODUCT MODULES

Implement the following integrated modules:

| Module ID | Module |
|---|---|
| QBL-01 | Market and academic hierarchy management |
| QBL-02 | Unified assessment evidence ledger |
| QBL-03 | Academic performance calculation engine |
| QBL-04 | Curriculum mastery and deficiency intelligence |
| QBL-05 | Multidimensional leaderboard engine |
| QBL-06 | School and regional performance aggregation |
| QBL-07 | QuizBox Q-Badge design system |
| QBL-08 | Badge qualification and issuance engine |
| QBL-09 | Learner academic passport |
| QBL-10 | Parent academic intelligence dashboard |
| QBL-11 | Teacher academic intelligence dashboard |
| QBL-12 | School leadership intelligence dashboard |
| QBL-13 | Trophy cabinet and Hall of Fame |
| QBL-14 | Achievement notifications and learner education |
| QBL-15 | Academic integrity and dispute management |
| QBL-16 | Credential verification registry |
| QBL-17 | Administration and scoring policy management |
| QBL-18 | Reporting, monitoring and operational analytics |

These module identifiers must remain stable throughout development.

---

## 5. MARKET, REGION, SCHOOL AND LEARNER HIERARCHY

Implement a flexible hierarchy supporting:

Global QuizBox Platform  
→ Market/Country  
→ Region or administrative territory  
→ District, where applicable  
→ School  
→ Academic level  
→ Class or class section  
→ Individual learner  
→ Subject performance

For Ghana, support the existing QuizBox curriculum levels and design for future expansion without hardcoding Ghana-specific structures throughout the application.

Distinguish between:

- Academic level, such as Basic 7.
- Actual classroom or section, such as Basic 7A.
- School membership.
- Market membership.
- Regional membership.
- Curriculum version.
- Academic year.
- Academic term.
- Competition season.

All school and class membership records must be historically traceable.

A learner transferring from one school to another must not cause historical school performance records to move to the new school.

A learner progressing from Basic 7 to Basic 8 must enter the new academic cohort while retaining historical achievements.

Learners without verified school membership may participate in eligible market-wide assessments, but must not represent an unverified school.

The architecture must support future white-label and international market deployments with separate curricula, academic calendars, administrative hierarchies, languages and scoring policies.

Do not compare unrelated national curricula as though they are academically equivalent.

---

## 6. LEADERBOARD NAVIGATION AND FILTERING

The leaderboard must support multidimensional navigation.

Required filters include market, region, district, school, academic level, class section, subject, performance category, academic year, term, competition and reporting period.

The user must not be forced to navigate every hierarchical level before accessing the desired comparison.

For example, the following queries must be possible:

- Ghana → Basic 9 → Mathematics → National Subject Leaderboard.
- Ghana → Ashanti Region → Basic 8 → Overall Mastery.
- Greater Accra → School → Basic 7 → Computing.
- School → Basic 9A → Individual Learner.
- Market → Most Improved Schools.
- Region → Competition Champions.
- Class → Weakest Curriculum Indicators.

Support separate ranking entity types:

1. Individual learners.
2. Class sections.
3. Schools.
4. Regions.
5. Markets, where valid comparable evidence exists.

The interface must distinguish between ranking learners within a region and ranking regions as institutions.

Persist relevant filter selections during navigation.

Support breadcrumbs, back navigation, URL-based filter state and shareable authorized reports.

---

## 7. UNIFIED ASSESSMENT EVIDENCE LEDGER

Build or extend a unified assessment event ledger that aggregates existing practice and competition activities.

Every valid assessment response must be traceable to its original activity.

Capture, where available:

- Event identifier.
- Learner identifier.
- Assessment attempt identifier.
- Question identifier and version.
- Equivalent question family identifier.
- Market.
- Region.
- School and class membership at assessment time.
- Academic level.
- Curriculum version.
- Subject.
- Strand.
- Sub-strand.
- Content standard.
- Learning indicator.
- Difficulty classification.
- Cognitive demand classification.
- Assessment mode.
- Selected response.
- Correctness.
- Marks awarded.
- Maximum marks.
- Whether hints or assistance were used.
- Whether the question was previously exposed.
- Attempt number.
- Server submission timestamp.
- Assessment completion status.
- Scoring policy version.
- Integrity review status.
- Ranking eligibility status.

Implement idempotent response ingestion.

Repeated requests caused by poor internet connectivity must not create duplicate scoring events.

Historical data must be classified into:

- Fully verified and eligible evidence.
- Valid descriptive learning records.
- Incomplete or unverified historical records.
- Excluded or invalid records.

Do not retrospectively award official mastery rankings where the historical data is insufficient to support them.

Provide reconciliation reports showing the volume and classification of migrated data.

---

## 8. QUIZBOX ACADEMIC PERFORMANCE INDICES

Maintain five distinct performance indices.

| Index | Definition |
|---|---|
| QMI | QuizBox Mastery Index |
| QPI | QuizBox Practice Index |
| QCI | QuizBox Competitive Index |
| QCOI | QuizBox Coverage Index |
| QGI | QuizBox Growth Index |

The QuizBox Mastery Index must be the default academic ranking measure.

Practice, competition, coverage and growth must remain independently measurable.

### 8.1 Descriptive learning metrics

Capture and display:

- Total practice sessions.
- Completed practice sessions.
- Total competitions entered.
- Completed competitions.
- Competitions won.
- Total submitted question responses.
- Unique questions answered.
- Correct responses.
- Incorrect responses.
- Average practice accuracy.
- Average competition score.
- Combined descriptive accuracy.
- Total eligible ranked assessment questions.
- Active learning days.
- Curriculum coverage.
- Mastered indicators.
- Learning deficiencies.
- Academic improvement.
- Current and historical ranks.

Clearly distinguish repeated learning attempts from unique question coverage.

### 8.2 Aggregated average score

Calculate descriptive accuracy from the underlying marks or response totals.

For equally weighted questions:

Aggregate accuracy = Total correct submitted responses ÷ Total valid submitted responses × 100.

For assessments with different maximum marks:

Aggregate score = Total marks awarded ÷ Total applicable maximum marks × 100.

Do not simply average session percentages when the number of questions or available marks differs.

For formal completed ranked assessments, account for unanswered required questions according to the published assessment rules. Do not allow omission of difficult questions to artificially improve scores.

Always disclose the denominator used.

Example validation fixture:

- Assessment A: 10 correct out of 10.
- Assessment B: 60 correct out of 100.
- Assessment C: 40 correct out of 50.

Expected aggregated response accuracy: 110 ÷ 160 × 100 = 68.75%.

The system must not incorrectly produce 80%.

### 8.3 QuizBox Mastery Index

Establish a version-controlled mastery methodology based on comparable assessment blueprints.

Ranked assessment blueprints must define:

- Required curriculum components.
- Required subjects.
- Number of questions.
- Assessment conditions.
- Cognitive demand distribution.
- Difficulty distribution.
- Subject and curriculum component weights.
- Minimum evidence requirements.
- Completion and retake rules.
- Assessment validity period.

Subject mastery must be calculated from appropriately comparable assessment evidence.

Overall QMI must be calculated as the weighted sum of eligible subject mastery scores.

All subject weights must sum to 100%.

Learners who have not completed the required subject or curriculum evidence must remain provisional for the corresponding ranking.

Do not treat missing assessment evidence as a demonstrated zero score.

Do not treat untested curriculum components as mastered.

Do not allow the same question or equivalent question family to provide unlimited ranked credit.

Distinguish ordinary practice, controlled ranked mastery assessments and verified competitions.

Competition results may contribute to mastery only where they satisfy the applicable assessment comparability and integrity requirements.

Where possible, provide equivalent qualifying assessment opportunities for learners who cannot attend competitions.

### 8.4 Assessment difficulty and comparability

Keep question difficulty and cognitive complexity as separate attributes.

Begin with educator-reviewed assessment blueprints and comparable forms.

Do not introduce arbitrary difficulty multipliers.

Establish an item performance analytics foundation for future empirical difficulty calibration, discrimination analysis and statistical test equating.

Where sufficient data and specialist validation become available, support more advanced psychometric methodologies, including Item Response Theory.

Do not represent these advanced methodologies as implemented until they have actually been developed, tested and validated.

### 8.5 Growth measurement

Measure academic improvement using comparable baseline and current assessments.

Growth in percentage points = Current comparable mastery score − Baseline comparable mastery score.

For example, growth from 52% to 76% is an improvement of 24 percentage points.

Do not compare incompatible grades, different curricula or substantially different assessment conditions without an established linking methodology.

### 8.6 Scoring policy governance

All scoring rules, subject weights, evidence requirements, tie rules and eligibility thresholds must be configurable through version-controlled policies.

Provide a human-readable methodology page.

Provide a scoring policy identifier in every finalized ranking record.

Policy changes must not silently modify historical rankings.

Any approved retrospective recalculation must be recorded as a new revision.

---

## 9. CURRICULUM MASTERY AND DEFICIENCY INTELLIGENCE

This is a core strategic component of QuizBox.

The platform must identify precisely where a learner is struggling, rather than simply displaying an overall percentage.

Use the existing curriculum architecture:

Academic Level  
→ Subject  
→ Strand  
→ Sub-strand  
→ Content Standard  
→ Learning Indicator  
→ Assessment Evidence

Every eligible question must be mapped to the appropriate curriculum component and curriculum version.

Where questions have multiple mappings, use an explicit attribution policy that prevents double-counting when scores are aggregated.

Do not assume that curriculum mapping automatically establishes assessment validity.

### 9.1 Mandatory subject drill-down

A parent or teacher selecting a subject must see:

- Overall subject mastery.
- Practice accuracy.
- Ranked assessment performance.
- Questions answered.
- Unique questions attempted.
- Correct and incorrect responses.
- Curriculum coverage.
- Current proficiency.
- Previous proficiency.
- Improvement or decline.
- Strongest areas.
- Weakest areas.
- Areas not yet assessed.
- Evidence sufficiency.
- Recommended next learning activities.

Clicking a subject must reveal its strands.

Clicking a strand must reveal its sub-strands.

Clicking a sub-strand must reveal content standards.

Clicking a content standard must reveal its learning indicators.

Clicking a learning indicator must reveal authorized assessment evidence, recurring misconceptions, recommended practice activities and available remediation opportunities.

### 9.2 Illustrative Computing drill-down

For a Basic 7 learner, the Computing subject may contain:

| Curriculum strand | Illustrative score |
|---|---:|
| Introduction to Computing | 92% |
| Productivity Software | 84% |
| Communication Networks | 58% |
| Computational Thinking | 43% |

Selecting Computational Thinking should reveal the applicable underlying sub-strands, such as:

- Introduction to Programming.
- Algorithm.
- Robotics.
- Artificial Intelligence.

The actual hierarchy must be populated from the validated QuizBox curriculum database.

Do not hardcode this illustrative example into production analytics.

A teacher must eventually be able to identify a deficiency at an individual indicator, such as the learner's understanding of programming data types or algorithms.

### 9.3 Deficiency classifications

Create an accessible, visually consistent performance colour system.

Proposed initial classifications:

| Performance | Colour | Interpretation |
|---|---|---|
| 80–100% | Deep green | Strong demonstrated performance |
| 68–below 80% | Teal | Proficient performance |
| 54–below 68% | Amber | Developing towards proficiency |
| 40–below 54% | Orange | Targeted improvement needed |
| Below 40% | Red | Priority learning support |
| Insufficient evidence | Grey | Not enough evidence to assess |

These initial boundaries reflect the previously reviewed curriculum framework but must be verified against current authoritative curriculum guidance before using official NaCCA terminology or claiming official alignment.

Make the thresholds configurable by market and curriculum version.

Always display the evidence count and coverage alongside the classification.

Where evidence is insufficient, show grey even if the learner has a high or low preliminary percentage.

Do not confuse lack of assessment evidence with lack of ability.

### 9.4 Evidence confidence

Every curriculum mastery score must carry an evidence status:

- Not assessed.
- Limited evidence.
- Provisional performance.
- Sufficient evidence.
- Verified performance.

Develop configurable evidence thresholds for indicators, sub-strands, strands and subjects.

A learner answering one question correctly must not receive an automatically verified 100% mastery classification.

For each assessed component, display:

- Number of valid scored questions.
- Number of unique question families.
- Number of qualifying assessments.
- Most recent assessment date.
- Relevant coverage.
- Evidence sufficiency.

If statistical confidence intervals are introduced, document their assumptions and limitations.

### 9.5 Deficiency prioritization

Build a transparent intervention prioritization engine.

Deficiency priority may consider:

- Distance from the expected proficiency benchmark.
- Curriculum importance.
- Repeated incorrect responses.
- Performance decline across comparable assessments.
- Evidence sufficiency.
- Prerequisite learning dependencies.

All prioritization rules must be explainable.

If insufficient evidence exists, recommend further diagnostic assessment instead of declaring an academic weakness.

Each identified deficiency must support a recommended action.

Example:

Subject: Mathematics  
Deficiency: Fractions and percentages  
Observed performance: 42%  
Evidence: 24 qualifying questions  
Recommended activity: Targeted practice on equivalent fractions and percentage conversion  
Next step: Complete a follow-up assessment  
Status: Priority improvement needed

Recommendations should use approved curriculum-linked QuizBox learning resources.

Where AI is used to summarize deficiencies, its recommendations must be grounded in actual assessment evidence and must not invent learner weaknesses.

### 9.6 Remediation lifecycle

Implement:

Deficiency detected → Recommended intervention → Practice assigned → Practice completed → Reassessment → Improvement measured → Deficiency status updated.

This closes the academic improvement loop.

Teachers and parents must be able to see whether recommended interventions have been completed and whether subsequent comparable assessments demonstrate improvement.

---

## 10. VISUAL ACADEMIC INTELLIGENCE AND DASHBOARD DESIGN

The performance intelligence system must be colorful, premium, easy to interpret and consistent with QuizBox's brand DNA.

Do not deliver dashboards consisting only of plain tables and percentages.

Build a reusable visual analytics component library.

### 10.1 Mandatory visualization components

| Component | Purpose |
|---|---|
| Mastery performance cards | Summarize important academic scores |
| Subject mastery bars | Compare subjects at a glance |
| Curriculum heatmaps | Identify strengths and deficiencies |
| Interactive learning trees | Navigate curriculum hierarchy |
| Progress line charts | Display improvement over time |
| Proficiency distribution charts | Show cohort performance distribution |
| Coverage rings | Display curriculum breadth |
| Comparative bar charts | Compare classes, schools and benchmarks |
| Q-Spectrum profile | Display distinct dimensions of learner achievement |
| Assessment evidence panels | Explain reliability of displayed scores |
| Rank movement charts | Display competitive progression |
| Intervention cards | Show recommended academic improvement actions |

Charts must be interactive where meaningful.

Support tooltips, accessible legends, descriptive labels, drill-down navigation and appropriate reporting filters.

Every chart must clearly communicate what its metric measures.

Do not normalize unlike measurements into a composite score unless an explicit validated methodology exists.

### 10.2 Curriculum heatmap requirements

Implement an interactive subject-by-topic heatmap.

Example:

| Subject | Strand 1 | Strand 2 | Strand 3 | Strand 4 |
|---|---:|---:|---:|---:|
| Mathematics | 92% | 78% | 45% | 62% |
| Computing | 84% | 91% | 58% | 43% |
| Science | 88% | 72% | 69% | 34% |

Use actual subject-specific curriculum labels in production.

Each cell must display its value, performance classification and evidence status.

Selecting a cell must open the appropriate drill-down.

Unassessed cells must have a distinct grey or patterned appearance.

Do not rely on colour alone to communicate performance.

Include icons, score values, status labels or patterns so that the system remains understandable to colour-blind users.

### 10.3 Visual design principles

Use the official QuizBox red, yellow, green and blue brand palette, sourced from approved brand assets.

Keep rank progression colours distinct in meaning from academic performance heatmap colours.

For example, red on a Q-Badge represents an unlocked rank milestone; red on a performance heatmap represents an area requiring academic support.

Never present the two visual systems without clear labels and explanatory context.

Use the existing QuizBox typography and approved logo.

Provide both appropriate light and dark interface treatments.

Reserve premium metallic and illuminated artwork for achievement experiences.

Do not overwhelm parent and teacher dashboards with unnecessary gaming effects.

Ensure excellent usability on mobile phones, tablets and desktop computers.

Support reduced-motion settings and accessible keyboard navigation.

---

## 11. PARENT ACADEMIC INTELLIGENCE DASHBOARD

Create a dedicated parent experience that translates assessment data into understandable academic guidance.

A parent should immediately understand:

- How well their child is performing.
- Which subjects are strongest.
- Which subjects need attention.
- Which specific curriculum areas are deficient.
- Whether the learner is improving.
- What the learner should study next.
- How the learner compares with eligible peers.
- Which Q-Badges the learner has earned.

The dashboard must contain:

1. Learner academic overview.
2. Overall mastery score.
3. Subject performance comparison.
4. Curriculum deficiency heatmap.
5. Priority intervention list.
6. Learning activity history.
7. Practice and competition statistics.
8. Academic improvement trend.
9. Current school, subject and national ranks.
10. Badge progression.
11. Completed and outstanding interventions.
12. Academic passport.
13. Downloadable or printable performance report.

Use plain-language explanations alongside academic metrics.

A parent should not need statistical expertise to interpret the dashboard.

Provide weekly and monthly progress summaries where the underlying evidence supports them.

Parents with multiple authorized children should be able to switch between learner profiles.

Do not allow parents to access another family's identifiable learner records.

---

## 12. TEACHER ACADEMIC INTELLIGENCE DASHBOARD

Develop a teacher experience that supports classroom instruction and targeted intervention.

The teacher must be able to select an assigned class, academic level, subject and reporting period.

Required capabilities:

- Class average mastery.
- Class assessment coverage.
- Proficiency distribution.
- Student performance heatmap.
- Subject and strand performance.
- Weakest curriculum indicators.
- Most common misconceptions supported by assessment evidence.
- Learners requiring immediate support.
- Learners demonstrating advanced performance.
- Learners with insufficient evidence.
- Comparison between assessments.
- Growth and decline trends.
- Intervention assignment.
- Follow-up assessment tracking.
- Exportable class performance reports.

Create a matrix in which learners form the rows and curriculum components form the columns.

Use colour-coded cells to reveal patterns.

The teacher must be able to identify whether a weakness is isolated to one learner or widespread across the class.

Example:

If 75% of assessed learners demonstrate weakness in a particular Mathematics indicator, the system should recommend reviewing that curriculum component with the class.

The system must disclose how many learners were assessed before making such a statement.

Teacher access must be restricted to authorized schools, assigned classes and applicable subjects.

Teachers must not be able to manually manipulate leaderboard rankings or issue official academic badges.

---

## 13. SCHOOL LEADERSHIP AND INSTITUTIONAL INTELLIGENCE

Create a school leadership dashboard supporting institutional performance management.

Required analytics include:

- Total registered learners.
- Verified eligible learners.
- Active learner participation.
- Verified cohort participation coverage.
- School mastery index.
- Class performance.
- Grade performance.
- Subject performance.
- Curriculum deficiency distribution.
- Academic growth.
- Competition results.
- School leaderboard position.
- Regional comparative position.
- National comparative position.
- Badge distribution.
- Institutional achievement history.

Allow school leadership to identify curriculum areas requiring teacher support, additional instruction or targeted learning interventions.

School comparisons must be based on comparable academic levels and evidence.

Do not rank schools solely by total questions answered or number of registered learners.

Within comparable cohorts, aggregate eligible learner mastery scores so that each learner contributes equally.

School Mastery Index = Sum of eligible learner mastery scores ÷ Number of eligible learners.

School participation coverage = Eligible assessed learners ÷ Verified cohort enrolment × 100.

Establish configurable institutional participation and minimum evidence thresholds.

Do not allow a large school or a school enrolling only its strongest students to receive an unfair ranking advantage.

Publish sample sizes and participation coverage alongside institutional rankings.

For cross-grade school comparisons, use an approved common grade-weighting policy and require sufficient evidence across the applicable grades.

---

## 14. THE QUIZBOX MARKET LEADERBOARD

Create a dedicated market leaderboard interface under the identity:

**QuizBox Academic League**

The leaderboard must display the Top 40 eligible ranking positions.

Maintain a private current rank for every eligible learner, including learners outside the Top 40.

Public leaderboard information must use the approved learner visibility and privacy policy.

### 14.1 Leaderboard categories

Implement separate views for:

- Mastery Champions.
- Practice Champions.
- Competition Champions.
- Rising Stars.
- Curriculum Champions.

The default view must be Mastery Champions.

The Practice leaderboard must reward meaningful learning engagement rather than unrestricted repetitive clicks or excessive screen time.

The Competition leaderboard must distinguish competition categories and assessment conditions.

The Growth leaderboard must require comparable baseline and current evidence.

The Coverage leaderboard must measure the breadth of genuinely assessed curriculum components, not merely question exposure.

Every ranking must specify its methodology, eligibility rules, cohort and reporting period.

### 14.2 Required ranking information

Display:

- Current rank.
- Learner alias or authorized identity.
- Q-Badge.
- Relevant score.
- Eligible cohort size.
- Questions answered.
- Rank movement.
- School or region where authorized.
- Previous best rank.
- Current achievement band.
- Ranking period.
- Eligibility status.
- Last updated timestamp.

Support shared ranks for ties.

Define ranking precision before calculating ties.

Use stable ordering for display without assigning artificial academic superiority to learners who are tied.

Where a tie crosses the tenth-place boundary, all genuinely tied eligible learners must receive equivalent rank honours.

### 14.3 Market claims

Label results accurately.

Use language such as:

“Top-performing Basic 9 Mathematics learners among eligible QuizBox participants in Ghana.”

Do not claim that QuizBox participants constitute a representative national student population unless that claim is independently established.

---

## 15. QUIZBOX SIGNATURE Q-BADGE DESIGN SYSTEM

This is a proprietary product differentiator and must receive the same development attention as the ranking engine.

Do not use generic third-party medal designs as the primary achievement identity.

The signature badge must consist of:

1. A central metallic or crystalline Q.
2. Four distinctive segmented QuizBox brand colours around the Q.
3. A clearly identifiable achievement scope.
4. A rank or rank-band identifier.
5. Optional championship distinctions.
6. A consistent approved QuizBox visual geometry.

Use the original QuizBox brand DNA and approved reference artwork.

The official QuizBox logo must not be distorted, redrawn inaccurately or replaced with an invented mark.

### 15.1 The four central Q materials

| Achievement identity | Central Q | Competitive scope |
|---|---|---|
| Bronze Q | Polished bronze | Verified class or class-section ranking |
| Silver Q | Polished silver | School-wide ranking within a comparable academic level |
| Gold Q | Polished gold | National subject ranking within an academic level |
| Diamond Q | Faceted diamond crystal | Overall national mastery within an academic level |

These identities communicate increasingly aspirational competitive scopes.

Regional and district rankings must remain available as intermediate competitive milestones.

Do not introduce a fifth metallic Q without formal product approval.

Where regional recognition is displayed, use a clearly labelled regional distinction that does not falsely imply national achievement.

### 15.2 The four-colour progression

The outer badge colours represent the learner's rank band.

| Rank | Outer colours | Achievement stage |
|---|---|---|
| Unranked | None | Assessment qualification pending |
| 41 and below | None | Q-Contender |
| 31–40 | Red | Q-40 Challenger |
| 21–30 | Red and Yellow | Q-30 Achiever |
| 11–20 | Red, Yellow and Green | Q-20 Excellence |
| 1–10 | Red, Yellow, Green and Blue | Q-Elite 10 |

The colour order is fixed:

Red → Yellow → Green → Blue.

Inactive segments must remain visible as dark or neutral structural segments.

The number of illuminated colours must be immediately distinguishable at small icon sizes.

The central Q material must remain independent of the outer rank colours.

### 15.3 The foundational badge collection

Develop sixteen qualifying badge combinations:

- Bronze Q-40, Q-30, Q-20 and Q-Elite.
- Silver Q-40, Q-30, Q-20 and Q-Elite.
- Gold Q-40, Q-30, Q-20 and Q-Elite.
- Diamond Q-40, Q-30, Q-20 and Q-Elite.

Also develop a neutral Q-Contender state and a distinct unranked or locked state.

The badge must not misrepresent a learner who has insufficient assessment evidence.

### 15.4 Unique Elite 10 badges

For ranks 1 through 10, display the exact rank number on the full four-colour badge.

Implement the following additional distinctions:

- Rank 1: Three championship stars.
- Rank 2: Two championship stars.
- Rank 3: One championship star.
- Ranks 4–10: Unique numbered Elite badges.

Apply this treatment across all four Q materials.

Generate the numbered versions programmatically from approved master templates.

The system must support forty numbered Elite configurations across the four Q materials.

Do not manually maintain individual artwork for every market, subject, academic year and student.

### 15.5 Badge category differentiation

The Q material communicates competitive scope.

A separate visible label must communicate the achievement category.

Examples:

- Bronze Q-Elite — Class Mastery.
- Silver Q-20 — School Practice.
- Gold Q-Elite — National Computing Mastery.
- Diamond Q-Elite — National Overall Mastery.

Reserve the unqualified title “Diamond Q National Mastery Champion” for verified overall national mastery achievement.

Practice, growth, coverage and competition awards must be clearly labelled and must not imply an academic mastery credential.

Where a category has no valid equivalent ranking scope, do not issue a misleading badge.

### 15.6 Badge visual assets

Create or integrate:

- Premium 3D badge renders.
- Lightweight scalable SVG badge icons.
- Transparent PNG assets.
- Small leaderboard icons.
- Trophy cabinet artwork.
- Animated badge unlocking sequences.
- Social sharing templates.
- Digital certificates.
- School recognition artwork.
- Student onboarding illustrations.
- Badge explanation posters.

Recommended output sizes include 24px, 32px, 48px, 64px, 128px, 256px, 512px and 1024px.

Maintain a consistent visual silhouette across all badge versions.

Diamond Q must have a distinct crystalline appearance.

Gold, silver and bronze must remain visually distinguishable under both light and dark display conditions.

Use exact approved brand colours.

Maintain an asset manifest with filenames, versions, dimensions, usage instructions and preview references.

No final artwork should be approved until reviewed at both leaderboard icon size and full trophy cabinet size.

---

## 16. BADGE QUALIFICATION, LIFECYCLE AND ISSUANCE

Build the badge engine as a deterministic service consuming validated ranking records.

The frontend may render badge states but must never independently establish award eligibility.

### 16.1 Badge states

Support:

- Locked.
- Unranked.
- Contender.
- Live qualifying badge.
- Provisional achievement.
- Finalized earned badge.
- Current title holder.
- Former title holder.
- Under review.
- Corrected or superseded.
- Revoked.

Live badges reflect the current ranking.

Permanent earned badges are issued only after the relevant ranking period has closed and the result has been validated.

A learner who loses a live rank must not lose a legitimate historical award.

### 16.2 Independent achievement progression

Bronze, Silver, Gold and Diamond Q badges must be independently earned.

Winning a class championship does not automatically qualify a learner for a school championship.

A learner may simultaneously hold:

- Bronze Q-Elite in class.
- Silver Q-20 in school.
- Gold Q-30 in Mathematics.
- Diamond Q-40 nationally.

The application must clearly display these separate achievements.

### 16.3 Small cohort governance

Always display the eligible cohort size.

A class rank of 9 out of 12 must not be represented as equivalent in competitive breadth to a national rank of 9 out of 20,000.

Create configurable minimum cohort requirements for official badge issuance.

Allow meaningful local recognition in small classes without overstating its prestige.

Provisional or insufficiently populated ranking boards must not automatically issue permanent championship credentials.

### 16.4 Badge registry

Every finalized badge must have a unique credential identifier.

Store:

- Recipient.
- Badge definition.
- Badge material.
- Rank band.
- Exact rank.
- Achievement category.
- Ranking cohort.
- Market.
- Region, where relevant.
- School or class, where relevant.
- Academic level.
- Subject, where relevant.
- Eligible cohort size.
- Scoring policy version.
- Ranking snapshot reference.
- Award period.
- Award timestamp.
- Verification status.
- Artwork template version.

Enforce idempotent issuance.

Reprocessing the same finalized ranking must not create duplicate credentials.

### 16.5 Special achievements

Provide an extensible rule-based architecture for future rare honours.

Potential achievements include:

- Triple Crown.
- Title Defender.
- Curriculum Conqueror.
- Perfect Scholar.
- Phoenix Scholar.
- Q-Legend.

Do not activate these awards before their qualification policies are defined and validated.

Rare awards must remain genuinely difficult to earn and must never be purchasable.

---

## 17. LEARNER TROPHY CABINET AND ACADEMIC PASSPORT

Every learner must have a dedicated achievement and performance history.

The trophy cabinet must display:

- Currently held badges.
- Previously earned badges.
- Highest achievement by scope.
- Subject-specific honours.
- Championship history.
- Badge progression.
- Upcoming milestone targets.
- Locked and achievable awards.

Allow learners to feature selected earned badges on authorized profiles.

The academic passport must retain:

- Academic level history.
- School membership history.
- Subject mastery history.
- Practice and competition activity.
- Academic growth.
- Verified achievements.
- Historical rankings.
- Curriculum coverage.
- Completed interventions.

Where sharing is authorized, generate personalized achievement cards and certificates.

Verification links and QR codes must disclose only approved information.

The verification service must not expose internal learner identifiers or private academic records.

Support credential correction and revocation.

---

## 18. LEARNER EDUCATION AND MOTIVATIONAL EXPERIENCE

The badge system must be actively explained within the application.

Do not assume that children will understand the significance of badges without guidance.

Create a dedicated “How Q-Badges Work” experience.

Teach the learner that:

- The central Q identifies the competitive achievement scope.
- The outer colours identify rank progression.
- More colours represent a higher rank band.
- All four colours represent the Elite 10.
- Exact rank numbers distinguish Elite 10 positions.
- The Bronze, Silver, Gold and Diamond materials represent different competitive accomplishments.

Use the signature message:

**Climb the ranks. Upgrade your Q.**

### 18.1 Onboarding experience

Develop a concise, visually attractive onboarding sequence.

Screen 1: Welcome to the QuizBox Academic League.

Screen 2: Understand your Bronze, Silver, Gold and Diamond Q.

Screen 3: Unlock your four colours.

Screen 4: Discover your current performance.

Screen 5: See your next achievable milestone.

Screen 6: Start learning and competing.

Provide permanent access to the badge explanation from the leaderboard and trophy cabinet.

### 18.2 Achievement notifications

Trigger meaningful notifications when learners:

- Qualify for their first official ranking.
- Enter the Top 40.
- Unlock yellow.
- Unlock green.
- Unlock blue.
- Enter the Top 10.
- Reach a championship position.
- Earn a finalized badge.
- Improve a verified deficiency.
- Achieve a personal best.
- Qualify for a higher competitive scope.

Example:

“You have unlocked your second colour. You are now ranked 28th in your school. Keep improving your mastery to work towards the Top 20.”

Notifications must be deduplicated, rate-limited and configurable.

Do not repeatedly notify learners about trivial ranking fluctuations.

Do not shame learners for rank decline.

Do not encourage excessive screen time or unhealthy competition.

Offer constructive next actions based on learning deficiencies, not merely additional question volume.

---

## 19. SECURITY, INTEGRITY AND GOVERNANCE

Implement security and academic integrity throughout the architecture.

Required controls include:

- Server-side authoritative scoring.
- Secure authentication.
- Role-based and row-level access controls.
- Verified school membership.
- Authorized guardian-learner relationships.
- Teacher and class authorization.
- Duplicate event prevention.
- Assessment attempt validation.
- Question versioning.
- Question family deduplication.
- Integrity review workflows.
- Audit trails.
- Restricted administrative privileges.
- Version-controlled scoring policies.
- Privacy-controlled public leaderboard projections.

Review applicable Ghanaian and target-market child-data protection requirements before public release.

Do not expose full learner names, precise locations, private learning deficiencies or detailed answer histories publicly by default.

Avoid public identification of low-performing children.

Where a learner's account is under an appropriate privacy restriction, honor that restriction across rankings, credentials, certificates and sharing features.

### 19.1 Assessment integrity

Implement safeguards against:

- Repeated easy-question farming.
- Multiple-account manipulation.
- Automated response submission.
- Browser-side score manipulation.
- Unfair question exposure.
- Selective abandonment of difficult assessments.
- Unauthorized school affiliation.
- Unauthorized answer-key modification.

Suspicious behaviour must trigger proportionate review rather than automatic accusations.

Poor connectivity, shared school devices or unusual response times must not independently establish cheating.

### 19.2 Dispute resolution

Provide a structured academic dispute mechanism.

Challenge submitted → Evidence retrieved → Academic review → Decision documented → Affected results recalculated → Revised ranking published.

If an answer key is proven incorrect, apply the approved correction to every affected learner.

Retain previous ranking versions and explain the correction.

Provide a “Why am I ranked here?” feature showing:

- Scoring methodology.
- Eligible assessment evidence.
- Relevant subject weights.
- Coverage.
- Cohort size.
- Rank.
- Eligibility conditions.
- Last calculation timestamp.

Every official ranking must be reproducible.

---

## 20. TECHNICAL ARCHITECTURE

Use the existing QuizBox application stack and verified repository conventions.

The expected architectural direction is Next.js, Vercel and Supabase/PostgreSQL, subject to confirmation during the initial codebase audit.

Implement the following logical architecture:

Practice Engine + Competition Engine  
→ Unified Assessment Evidence Ledger  
→ Validation and Integrity Processing  
→ Curriculum Mastery Engine  
→ Learner Performance Aggregation  
→ Institutional Aggregation  
→ Ranking Engine  
→ Q-Badge Qualification Engine  
→ Credential Issuance  
→ Dashboards, Notifications, Academic Passport and Hall of Fame.

### 20.1 Logical database entities

Audit existing tables before introducing new entities.

Potential logical entities include:

- markets
- regions
- districts
- schools
- academic_levels
- class_sections
- academic_periods
- learner_enrolments
- guardian_relationships
- teacher_assignments
- curriculum_versions
- question_versions
- question_families
- assessment_blueprints
- assessment_attempts
- answer_events
- scoring_policies
- learner_indicator_metrics
- learner_standard_metrics
- learner_substrand_metrics
- learner_strand_metrics
- learner_subject_metrics
- learner_mastery_metrics
- class_performance_metrics
- school_performance_metrics
- region_performance_metrics
- market_performance_metrics
- ranking_cohorts
- leaderboard_snapshots
- leaderboard_entries
- badge_definitions
- badge_templates
- badge_eligibility_rules
- badge_awards
- badge_award_events
- credential_verifications
- learner_interventions
- intervention_assessments
- integrity_flags
- score_disputes
- score_adjustments
- achievement_notifications
- audit_events

These are proposed logical entities, not authorization to create duplicate tables.

Establish a canonical ownership model for every data type.

### 20.2 Aggregation and performance

Do not recalculate the entire historical assessment ledger whenever a user opens a dashboard.

Use appropriate combinations of:

- Incremental aggregation.
- Scheduled aggregation.
- Database indexes.
- Optimized SQL queries.
- Materialized or persisted aggregate structures.
- Ranking snapshots.
- Background processing.
- Cache invalidation.
- Pagination.
- Idempotent processing.
- Transactional consistency.

Competition leaderboards may require near-real-time updates.

Personal learning dashboards should update promptly after eligible activities.

Institutional and national rankings may use controlled scheduled refreshes.

Display actual refresh timestamps.

Historical rankings must be reproducible from the applicable evidence and scoring policy.

Use appropriate PostgreSQL ranking functions with published tie semantics.

### 20.3 API contracts

Extend existing API conventions to support:

- Market leaderboard.
- Regional leaderboard.
- School leaderboard.
- Class leaderboard.
- Subject leaderboard.
- Learner current rank.
- Learner performance.
- Subject mastery.
- Curriculum indicator drill-down.
- Parent dashboard.
- Teacher dashboard.
- Institutional dashboard.
- Badge progression.
- Badge collection.
- Credential verification.
- Learning intervention.
- Ranking dispute.
- Scoring methodology.

All APIs must validate inputs, authorization, market boundaries, pagination and filter combinations.

Do not return private raw assessment data through public leaderboard endpoints.

Document every endpoint and its expected response structure.

---

# 21. PHASED DEVELOPMENT AND TEST-DRIVEN EXECUTION

Execute the programme in the following order.

Each phase must have an implementation plan, acceptance criteria, automated tests, evidence of execution and a documented completion report.

Do not advance beyond a failed dependency gate.

## PHASE 00 — DISCOVERY, AUDIT AND BASELINE

**Objective:** Establish the actual state of QuizBox before modification.

Inspect:

- Repository architecture.
- Existing routes.
- Database schemas.
- Supabase environments.
- Practice engine.
- Competition engine.
- Curriculum data.
- School onboarding.
- Authentication and user roles.
- Existing learner statistics.
- Brand assets.
- Existing leaderboards and gamification.
- Automated test infrastructure.
- Deployment configuration.

Deliver:

- Existing system architecture map.
- Database entity relationship map.
- Data availability and quality assessment.
- Existing component inventory.
- Gap analysis.
- Implementation dependency register.
- Risk register.
- Baseline regression test report.
- Planned migration strategy.

Gate:

No significant schema changes until the audit is completed and the implementation plan is grounded in actual repository evidence.

## PHASE 01 — MARKET AND ACADEMIC HIERARCHY

Implement or extend market, regional, district, school, academic level, class-section and historical enrolment structures.

Tests:

- Create and retrieve authorized market records.
- Verify correct regional and school associations.
- Confirm class membership.
- Confirm historical affiliation preservation.
- Confirm grade progression.
- Confirm market isolation.
- Confirm unauthorized membership changes are rejected.

Acceptance:

Every eligible learner can be assigned to an unambiguous historical academic cohort.

## PHASE 02 — ASSESSMENT LEDGER AND DATA RECONCILIATION

Integrate practice and competition evidence.

Implement deduplication, assessment versioning, historical data classification and authoritative server-side scoring.

Tests:

- Repeated submission generates one scored event.
- Incorrect answer is recorded correctly.
- Unanswered required assessment items follow policy.
- Network retry does not inflate marks.
- Repeated question families do not inflate ranked evidence.
- Historical events retain original enrolment context.
- Reprocessing source data produces consistent aggregates.

Acceptance:

All usable learning events are reconciled, traceable and classified.

## PHASE 03 — PERFORMANCE AND MASTERY ENGINE

Implement descriptive metrics, subject mastery, overall QMI, practice, competition, coverage and growth indices.

Create deterministic scoring fixtures.

Tests:

- Aggregated accuracy fixture returns 68.75%.
- Subject weights must sum to 100%.
- Missing required subject evidence produces provisional status.
- Repeated easy questions do not generate unlimited mastery credit.
- Unverified assessments are excluded from official mastery rank.
- Equivalent controlled competition evidence is attributed correctly.
- Growth from 52% to 76% returns 24 percentage points.
- Identical input evidence and policy produce identical outputs.

Acceptance:

All published scores are reproducible and pass the approved scoring fixtures.

## PHASE 04 — CURRICULUM DRILL-DOWN AND DEFICIENCY ENGINE

Implement the complete subject-to-indicator hierarchy.

Implement evidence sufficiency, coverage, deficiency detection and remediation recommendations.

Tests:

- Subject aggregates reconcile to their curriculum components.
- Clicking a subject retrieves the correct strands.
- Clicking a strand retrieves the correct sub-strands.
- Learning indicators retrieve the correct mapped assessment evidence.
- Multi-indicator mapping does not double-count total marks.
- An unassessed indicator displays insufficient evidence rather than zero mastery.
- A single correct response does not establish verified mastery.
- Deficiency recommendations correspond to actual curriculum evidence.
- Follow-up assessments update remediation status correctly.

Acceptance:

A learner's performance can be explained down to the applicable curriculum learning indicator.

## PHASE 05 — RANKING AND INSTITUTIONAL AGGREGATION

Implement all individual and institutional rankings.

Tests:

- Market rankings reconcile with the eligible cohort.
- Regional rankings use the correct market and region.
- School rankings respect academic level.
- Class sections are not confused with academic grades.
- Subject rankings do not include unrelated subjects.
- Tied learners receive equivalent ranks.
- Small cohorts receive the applicable qualification status.
- Larger schools are not rewarded merely for enrolment volume.
- School participation coverage uses the verified denominator.
- Current and historical reporting periods are isolated.
- Cross-market incomparable curricula are not combined.

Institutional fixture:

School A: 400 eligible learners out of 500; average mastery 82%.

School B: 80 eligible learners out of 100; average mastery 89%.

School C: 20 eligible learners out of 300; average mastery 96%.

Expected:

School B outranks School A.

School C is marked provisional if it fails the configured participation threshold.

Acceptance:

Rankings are defensible, transparent, correctly filtered and reproducible.

## PHASE 06 — QUIZBOX VISUAL DESIGN AND Q-BADGE ASSETS

Build the approved achievement design system.

Create visual prototypes before integrating them into production interfaces.

Deliver:

- Sixteen qualifying Q-Badge master designs.
- Neutral contender and unranked states.
- Numbered Elite 10 variations.
- Championship stars.
- Asset manifest.
- Animation prototypes.
- Learner education artwork.
- Light and dark interface examples.
- Leaderboard component library.

Tests:

- Bronze, Silver, Gold and Diamond are distinguishable.
- One, two, three and four unlocked colours are distinguishable.
- Badge appearance remains legible at 24px and 48px.
- Exact ranks remain legible.
- Artwork conforms to the official QuizBox brand.
- Inactive colours do not appear unlocked.
- Light and dark treatments meet accessibility requirements.
- Reduced-motion settings are respected.

Acceptance:

Visual assets must pass brand and product review before being treated as final.

## PHASE 07 — BADGE ENGINE AND CREDENTIAL REGISTRY

Implement deterministic badge qualification and issuance.

Mandatory boundary tests:

| Rank | Expected result |
|---:|---|
| Unranked | Locked or unranked state |
| 41 | Contender |
| 40 | Red |
| 31 | Red |
| 30 | Red and Yellow |
| 21 | Red and Yellow |
| 20 | Red, Yellow and Green |
| 11 | Red, Yellow and Green |
| 10 | All four colours |
| 3 | All four colours and one star |
| 2 | All four colours and two stars |
| 1 | All four colours and three stars |

Additional tests:

- Class scope returns Bronze.
- School scope returns Silver.
- National subject mastery returns Gold.
- Overall national mastery returns Diamond.
- Invalid scopes are rejected.
- Ineligible ranking cannot issue an official badge.
- Live ranking change updates the live badge.
- Finalized historical badge remains unchanged after rank decline.
- Reprocessing finalized results creates no duplicate award.
- Corrected rank produces an auditable credential revision.
- Revoked credential is correctly identified by the verification service.

Acceptance:

Every issued badge accurately represents a validated achievement.

## PHASE 08 — MARKET LEADERBOARD FRONTEND

Implement the production leaderboard interface.

Required features:

- Market navigation.
- Geographic filters.
- School and class filters.
- Academic level filters.
- Subject filters.
- Category tabs.
- Top 40 ranking display.
- Elite 10 visual treatment.
- Current learner rank.
- Rank movement.
- Badge explanation.
- Next milestone.
- Ranking methodology access.

Tests:

- Filters produce the correct query results.
- Browser navigation preserves valid filter state.
- Mobile layout remains usable.
- Empty cohorts display an informative state.
- Loading and error states function correctly.
- Public results expose only approved information.
- Tied positions display correctly.
- Top 40 includes all qualifying tied positions at the boundary.

Acceptance:

The leaderboard is attractive, responsive, informative and connected to authoritative ranking data.

## PHASE 09 — PARENT, TEACHER AND SCHOOL DASHBOARDS

Implement all performance intelligence interfaces.

Tests:

- Parent sees only authorized children.
- Teacher sees only authorized classes and subjects.
- School administrator sees only authorized institutional records.
- Subject scores reconcile with source aggregates.
- Heatmap colours match configured performance bands.
- Insufficient evidence is correctly labelled.
- Clicking every curriculum hierarchy level works.
- Deficiencies include evidence and recommended actions.
- Charts correctly distinguish practice and mastery.
- Reporting period changes update all applicable metrics.
- Printable and exported reports reconcile with the displayed data.
- Colour-blind users can interpret statuses without relying on colour alone.

Acceptance:

Parents and teachers can identify and act on specific learning deficiencies without needing to inspect raw database records.

## PHASE 10 — TROPHY CABINET, ACADEMIC PASSPORT AND LEARNER EDUCATION

Implement:

- Personal badge collection.
- Historical achievement records.
- Current milestone targets.
- Academic passport.
- Badge education experience.
- Achievement notifications.
- Authorized social sharing.
- Credential verification.
- Hall of Fame.

Tests:

- Historical badges remain after grade progression.
- Historical badges remain after school transfer.
- Notifications are not duplicated.
- Private achievements cannot be shared without appropriate authorization.
- Verification identifiers cannot expose private learner data.
- Archived awards are distinguished from active titles.
- Learner can understand badge meaning from onboarding.
- Reduced-motion and notification preferences work.

Acceptance:

The achievement ecosystem is understandable, motivational and historically persistent.

## PHASE 11 — ACADEMIC INTEGRITY, SECURITY AND DISPUTES

Implement and test comprehensive governance controls.

Tests:

- Unauthorized learner access fails.
- Cross-school access fails.
- Cross-market access fails.
- Client-side score tampering fails.
- Unauthorized badge issuance fails.
- Unauthorized scoring policy changes fail.
- Duplicate submission attacks do not inflate scores.
- Incorrect answer-key correction updates every affected score.
- Published ranking revisions retain historical traceability.
- Public verification reveals only approved fields.
- Sensitive administrative actions are audited.
- Applicable privacy and retention workflows operate correctly.

Acceptance:

No unresolved critical or high-severity security defect remains.

Complete an appropriate database security and permissions review.

## PHASE 12 — PERFORMANCE, LOAD AND RESILIENCE TESTING

Test with realistic synthetic datasets.

Include scenarios representing:

- 1,000 learners.
- 10,000 learners.
- 100,000 learners.
- A projected larger market deployment.
- Millions of assessment events.
- Simultaneous competition submissions.
- Repeated requests during unstable connectivity.
- Scheduled ranking refreshes.
- Large school and regional reports.

Establish measured performance targets appropriate to the current infrastructure.

Proposed initial service objectives for validation:

- Cached leaderboard API: p95 response within 500 milliseconds under the agreed pilot load.
- Common dashboard API: p95 response within 1 second under the agreed pilot load.
- No lost accepted assessment events.
- No duplicate scored events.
- No inconsistent badge issuance.

These are proposed engineering targets, not claims of currently achieved performance.

Use actual profiling evidence to adjust indexes, queries, aggregation schedules and caching strategies.

Acceptance:

Measured performance and resilience are sufficient for the intended rollout population.

## PHASE 13 — GHANA PILOT AND ACADEMIC VALIDATION

Conduct a controlled pilot before national production activation.

Include, where practical:

- Different school sizes.
- Public and private schools.
- Different geographic areas.
- Different academic levels.
- Learners with varying performance levels.
- Learners using mobile devices and shared school computers.
- Learners experiencing intermittent connectivity.

Evaluate:

- Scoring validity.
- Ranking credibility.
- Assessment comparability.
- Small-cohort effects.
- Learner understanding of badges.
- Parent interpretation of visual analytics.
- Teacher usefulness of deficiency reports.
- Participation coverage.
- Unfair ranking incentives.
- Retention and engagement.
- Technical reliability.

Have appropriate educators and assessment specialists review the methodology.

Do not treat pilot engagement alone as proof of academic validity.

Acceptance:

The scoring policy, badge rules and dashboard interpretation have been reviewed and approved for the intended production use.

## PHASE 14 — CONTROLLED PRODUCTION RELEASE

Release through feature flags and staged deployment.

Recommended activation order:

1. Internal administrative analytics.
2. Learner private performance intelligence.
3. Authorized parent dashboards.
4. Teacher and school dashboards.
5. Provisional leaderboard.
6. Live Q-Badge progression.
7. Official finalized badge issuance.
8. Public verified achievement features.
9. Market-wide championship features.

Monitor operational errors, database performance, ranking disputes, integrity flags and badge issuance.

Maintain rollback or feature-disable capability.

Do not activate official public rankings before the evidence, privacy, security and academic validation gates have passed.

---

## 22. CROSS-PHASE REGRESSION TEST REQUIREMENTS

Maintain a growing regression suite throughout the programme.

Every subsequent phase must preserve previously validated functionality.

Use the existing project testing framework or establish an appropriate one if absent.

Required test categories:

- Unit tests.
- Database constraint tests.
- Migration tests.
- Scoring fixture tests.
- Integration tests.
- API authorization tests.
- End-to-end browser tests.
- Responsive interface tests.
- Accessibility tests.
- Visual regression tests.
- Load tests.
- Historical reconciliation tests.
- Security tests.

Use synthetic learner identities and assessment records in testing environments.

Do not use identifiable production learner data unnecessarily.

No test may be marked as passed unless it was actually executed and produced the expected result.

Clearly report tests that are blocked, not run, skipped or dependent on unavailable infrastructure.

---

## 23. PRODUCT ANALYTICS AND COMMERCIAL VALIDATION

QuizBox must measure the effectiveness of this ecosystem after release.

Track:

- Percentage of learners qualifying for rankings.
- Percentage of learners unlocking their first colour.
- Badge progression by academic level.
- Learner return frequency.
- Assessment completion rates.
- Verified mastery improvement.
- Curriculum deficiency reduction.
- Parent dashboard usage.
- Teacher dashboard usage.
- Intervention completion.
- School participation coverage.
- Competition participation.
- Authorized achievement sharing.
- Ranking dispute rates.
- Badge verification activity.

Do not optimize solely for time spent or volume of questions answered.

Prioritize measurable learning improvement and sustainable participation.

The public academic ranking and essential achievement opportunities must remain accessible without purchasing a ranking advantage.

Commercial opportunities may include:

- Premium parent analytics.
- Institutional licences.
- School benchmarking services.
- Advanced reporting.
- Sponsored academic championships.
- Market-specific white-label deployments.

Maintain a strict separation between commercial entitlements and academic merit.

---

## 24. CONTINUITY AND DEVELOPMENT DOCUMENTATION

Maintain a dedicated documentation directory for the QuizBox Academic League programme.

Use repository conventions and establish the equivalent of the following records:

- MASTER_IMPLEMENTATION_PLAN.md
- EXISTING_SYSTEM_AUDIT.md
- ARCHITECTURE.md
- DATA_DICTIONARY.md
- SCORING_METHODOLOGY.md
- CURRICULUM_MASTERY_RULES.md
- LEADERBOARD_RULES.md
- BADGE_DESIGN_SYSTEM.md
- BADGE_ASSET_MANIFEST.md
- BADGE_ELIGIBILITY_RULES.md
- API_CONTRACTS.md
- SECURITY_AND_PRIVACY.md
- MIGRATION_REGISTER.md
- TEST_REGISTER.md
- VALIDATION_REPORT.md
- DECISION_REGISTER.md
- RISK_REGISTER.md
- DEPENDENCY_REGISTER.md
- CHANGELOG.md
- HANDOVER.md

Maintain current documentation alongside implementation.

Do not leave critical decisions exclusively in chat history.

At the end of each phase, update:

- What was implemented.
- Files created.
- Files modified.
- Database changes.
- APIs introduced or modified.
- Tests executed.
- Tests passed.
- Tests failed.
- Tests not executed.
- Outstanding issues.
- Assumptions.
- Security considerations.
- Remaining dependencies.
- Rollback or recovery instructions.
- Next phase requirements.

Maintain a clear synchronization register so that subsequent development agents can continue without repeating completed work or losing architectural decisions.

---

## 25. MANDATORY PHASE COMPLETION REPORT

At the end of every phase, provide the following structured report:

**Phase ID and title**

**Implementation status:** Not started / In progress / Blocked / Passed / Passed with documented limitations.

**Scope completed:** Describe the implemented functionality.

**Files created:** List actual repository paths.

**Files modified:** List actual repository paths.

**Database migrations:** List actual migration references.

**Automated tests:** Provide test names and actual execution results.

**Visual validation:** Provide screenshots or actual preview references where applicable.

**Security validation:** State checks performed and findings.

**Data reconciliation:** Report relevant source and aggregate totals.

**Outstanding risks:** Identify unresolved risks and limitations.

**Decisions made:** Record assumptions and discretionary implementation choices.

**Acceptance criteria:** Mark each criterion as passed, failed or blocked.

**Next phase:** State prerequisites and required actions.

**Handover instructions:** Explain how another development agent can safely continue.

Do not make unsupported completion claims.

---

## 26. FINAL RELEASE ACCEPTANCE CRITERIA

The product is not considered complete until the following outcomes are demonstrated:

1. All eligible practice and competition records are aggregated accurately.
2. Academic mastery is separated from descriptive participation metrics.
3. Market, regional, school, class, subject and individual rankings function correctly.
4. Every official rank is reproducible from its source evidence.
5. Every eligible badge accurately reflects the rank band and competitive scope.
6. Bronze, Silver, Gold and Diamond Q identities are visually distinctive.
7. The four-colour progression is consistent throughout the application.
8. All Elite 10 positions have distinguishable numbered badges.
9. Learners understand how to earn and defend their badges.
10. Parents can identify specific subject deficiencies.
11. Teachers can identify individual and class-wide curriculum weaknesses.
12. School leadership can interpret verified institutional performance.
13. Every curriculum drill-down reaches the applicable learning indicator.
14. Missing evidence is distinguished from poor performance.
15. Remediation activities are linked to identified deficiencies.
16. Academic growth is measured using comparable evidence.
17. Historical academic achievements survive school transfers and grade progression.
18. Unauthorized access to learner information is prevented.
19. Disputed scores can be investigated and corrected consistently.
20. Badge issuance is idempotent, auditable and verifiable.
21. The platform performs reliably under the approved target load.
22. Existing QuizBox functionality remains operational.
23. Documentation and handover records are complete.
24. Visual assets pass official QuizBox brand review.
25. The scoring methodology passes appropriate academic review.
26. Production activation is controlled, reversible where feasible and monitored.

---

## 27. FINAL EXECUTION COMMAND

Begin with Phase 00.

Inspect the actual QuizBox repository and database architecture before implementing changes.

Establish the baseline, identify reusable functionality, document gaps, determine dependencies and prepare the phased development plan.

Proceed systematically through the phases, maintaining the programme documentation and test register.

Continue autonomously through safe, validated development activities without requesting unnecessary confirmations.

Where decisions can be made within the approved product direction, document them and proceed.

Stop at material security, academic validity, irreversible migration or production deployment blockers that require authorization or evidence.

Do not substitute mockups for working functionality.

Do not substitute attractive dashboards for reliable academic data.

Do not substitute generic medals for QuizBox's proprietary Q-Badge identity.

Do not substitute high participation volume for demonstrated academic mastery.

The final product must establish QuizBox as a trusted, visually distinctive and academically meaningful competitive learning ecosystem.

Its success must be evident in three outcomes:

**Learners know what to achieve.**

**Parents and teachers know where learning improvement is needed.**

**Schools and markets can trust the performance intelligence being presented.**

Build QuizBox to lead, not imitate.

**QUIZBOX — PLAY. LEARN. WIN.**

**CLIMB THE RANKS. UPGRADE YOUR Q.**
