// The list behind Admin > Feature switches. Each switch is one row in public.platform_settings (key "flags.<name>", scope global, value true/false),
// read by the database functions and screens of that feature. Turning a switch off hides or closes the feature; turning it back on restores it
// with nothing lost, because no switch deletes data. A switch that exists in the database but not in this list still appears, under "Other switches",
// so a newly installed feature can be controlled before this list is updated.

export type SwitchKind = "feature" | "payments" | "safety" | "look";
export type SwitchArea = "Learning" | "Teachers and classes" | "Families and sponsors" | "Challenges and competitions" | "Payments and selling" | "Staff and partners" | "Look and presentation" | "Other switches";

export type SwitchInfo = {
  key: string;            // the setting name, always "flags.<name>"
  name: string;           // what the owner calls it
  area: SwitchArea;
  on: string;             // what people get when it is on
  off: string;            // what happens when it is off
  kind: SwitchKind;       // payments and safety switches ask for an extra confirmation
  requires?: string[];    // other switches that must be on for this one to work
  screenOnly?: boolean;   // read by screens only, with no database part, so it can be set before any migration creates its row
};

export const AREAS: SwitchArea[] = ["Learning", "Teachers and classes", "Families and sponsors", "Challenges and competitions", "Payments and selling", "Staff and partners", "Look and presentation", "Other switches"];

export const FEATURE_SWITCHES: SwitchInfo[] = [
  // Learning
  { key: "flags.offline_learning", name: "Offline learning", area: "Learning", kind: "feature",
    on: "Content marked for offline use may be used without a connection.", off: "Reserved. No screen uses it yet, so it changes nothing today." },
  { key: "flags.school_directory", name: "School directory", area: "Learning", kind: "feature",
    on: "Students and teachers pick their school from the directory and can suggest a missing school for staff approval.", off: "People type their school name as before. The directory and suggestions are hidden." },

  { key: "flags.help_admin_guides", name: "Administrator guides in Help", area: "Staff and partners", kind: "feature",
    on: "Support staff who are signed in see the platform administrator guides in Help. Nobody else does.", off: "The administrator guides are shown to nobody. They can still be edited in Help guides." },

  // Teachers and classes
  { key: "flags.repeat_assignments", name: "Repeat assignments", area: "Teachers and classes", kind: "feature",
    on: "Teachers can repeat an assignment every week, and learners get a due-soon reminder.", off: "The repeat option is hidden and no new repeats are published. Existing assignments stay." },
  { key: "flags.teacher_profile_edit", name: "Teachers edit their profile", area: "Teachers and classes", kind: "feature",
    on: "A teacher can edit their own name, school, subjects and classes taught.", off: "The edit option is hidden. Staff can still change a teacher's details." },
  { key: "flags.mock_exams", name: "Mock exams", area: "Teachers and classes", kind: "feature",
    on: "Teachers and verified sponsors build mock exams from several years, assign them, read results and export them.", off: "Mock exams disappear from menus and cannot be started. Saved exams and results are kept." },
  { key: "flags.mock_exam_links", name: "Mock exam links", area: "Teachers and classes", kind: "feature", requires: ["flags.mock_exams"],
    on: "Sponsors share a mock exam by link for a number of places paid in Coins.", off: "Links stop opening and no new links can be made. Paid places are kept." },
  { key: "flags.teacher_cash_rewards", name: "Teacher cash rewards", area: "Teachers and classes", kind: "payments",
    on: "Teachers can attach school-funded cash reward promises to scheduled classwork.", off: "Teacher cash reward promises are disabled; non-cash recognition remains available." },

  // Families and sponsors
  { key: "flags.scheduled_assignments", name: "Scheduled assignments", area: "Families and sponsors", kind: "feature",
    on: "Parents and teachers can schedule daily practice plans with Learning Intelligence and rewards.", off: "Scheduled assignments are hidden; existing history and rewards remain intact." },
  { key: "flags.family_workspace", name: "Family workspace", area: "Families and sponsors", kind: "feature",
    on: "Parents and sponsors link or add children, give them work and buy for them.", off: "The Family workspace disappears from the menu and family actions are refused. Families and links are kept." },
  { key: "flags.guardian_consent_required", name: "Guardian links need consent", area: "Families and sponsors", kind: "safety",
    on: "A guardian link waits for the learner or guardian to accept before it works.", off: "A guardian link works without that acceptance." },
  { key: "flags.sponsor_consent_required", name: "Sponsor links need consent", area: "Families and sponsors", kind: "safety",
    on: "A sponsor link waits for the learner (or their guardian) to accept before it works. Keep this on.", off: "A sponsor link works without the learner's acceptance. Only for testing." },

  // Challenges and competitions
  { key: "flags.paid_challenges", name: "Paid challenge places", area: "Challenges and competitions", kind: "payments",
    on: "Open challenges give a few free places, then sponsors pay for more.", off: "Challenges have no paid places, as before." },
  { key: "flags.sponsor_school_aiming", name: "Sponsored challenge for one school", area: "Challenges and competitions", kind: "feature",
    on: "Staff may aim a sponsored challenge at one verified school.", off: "Sponsored challenges are aimed as before." },
  { key: "flags.interschool", name: "Inter-school competitions", area: "Challenges and competitions", kind: "feature",
    on: "Organisers run inter-school competitions: school registration, rounds and results.", off: "Inter-school screens disappear and actions are refused. Competitions and results are kept." },
  { key: "flags.interschool_public", name: "Inter-school public pages", area: "Challenges and competitions", kind: "feature", requires: ["flags.interschool"],
    on: "Public competition pages, campaign links, QR codes and results are visible to everyone.", off: "Public pages and links show nothing. Organisers still see their competitions." },
  { key: "flags.interschool_sponsorship", name: "Inter-school sponsorship", area: "Challenges and competitions", kind: "payments", requires: ["flags.interschool"],
    on: "Sponsors get quotations and invoices and can pay online for inter-school competitions.", off: "No new invoices or payments. Paid invoices are kept." },
  { key: "flags.certificate_fixture_gallery", name: "Certificate design fixtures", area: "Challenges and competitions", kind: "look", screenOnly: true,
    on: "Platform administrators can review fictional certificate samples.", off: "The fixture gallery is closed." },
  { key: "flags.interschool_certificates", name: "Inter-school certificates", area: "Challenges and competitions", kind: "feature", requires: ["flags.interschool"],
    on: "Learners and schools get certificates for inter-school competitions.", off: "No new certificates are issued. Issued ones are kept." },
  { key: "flags.interschool_prizes", name: "Inter-school prize ledger", area: "Challenges and competitions", kind: "payments", requires: ["flags.interschool"],
    on: "Organisers set prizes, winners are created from final results, and administrators verify, approve and record each prize. Cash also needs the cash-prize decision.", off: "No prize records can be created or changed. Existing records are kept." },
  { key: "flags.interschool_series", name: "Inter-school weekly series", area: "Challenges and competitions", kind: "feature", requires: ["flags.interschool"],
    on: "Organisers can create the next week of a repeating inter-school competition as a draft.", off: "No new weekly copies can be made. Existing competitions and copies are kept." },
  { key: "flags.interschool_series_fresh", name: "Inter-school series: no repeated questions", area: "Challenges and competitions", kind: "feature", requires: ["flags.interschool_series"],
    on: "A new week of a series draws questions that earlier weeks did not use. If the bank is too small it repeats the longest-unused ones and reports how many.", off: "Each week draws from the whole question pool, so weeks may share questions." },
  { key: "flags.league_hierarchy", name: "Academic League: regions, periods and enrolments", area: "Teachers and classes", kind: "feature",
    on: "Administrators and school staff can record regions, academic periods and where each learner is enrolled, with history kept.", off: "These League functions are refused. Anything already recorded is kept." },
  { key: "flags.league_dashboard_insights_v1", name: "Academic League: learner insights", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_descriptive", "flags.league_time_to_finish", "flags.league_scoring_mastery", "flags.league_scoring_indices"],
    on: "Learners and consented guardians can read period-based League metrics, time, mastery and scoring-index summaries.", off: "League learner insights are closed. Existing evidence and scores are kept." },
  { key: "flags.league_school_dashboard_v1", name: "Academic League: school insights", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_dashboard_insights_v1", "flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_descriptive", "flags.league_time_to_finish"],
    on: "Verified school staff can read period and class aggregate League progress without learner-level answers.", off: "School League insights are closed. Existing evidence and results are kept." },
  { key: "flags.league_teacher_dashboard_v1", name: "Academic League: assigned-class teacher insights", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_school_dashboard_v1"],
    on: "Teachers can read aggregate League progress only for active classes assigned to them.", off: "Assigned-class teacher League insights are closed. Existing evidence and results are kept." },
  { key: "flags.league_trophy_cabinet_v1", name: "Academic League: trophy cabinet", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_badge_issuance"],
    on: "Learners and consented guardians can read the learner's own badge history, with active titles kept apart from archived awards.", off: "The trophy cabinet is closed. Awards already registered are kept." },
  { key: "flags.league_academic_passport_v1", name: "Academic League: academic passport", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_badge_issuance"],
    on: "Learners and consented guardians can read the learner's level and school history and their highest badge in each scope.", off: "The academic passport is closed. Enrolment history and awards are kept." },
  { key: "flags.league_passport_mastery_v1", name: "Academic League: passport subject history", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_scoring_results"],
    on: "Learners and consented guardians can read, for each finished term, the official overall mastery result and how each subject went.", off: "Subject history is closed. Stored results are kept." },
  { key: "flags.league_passport_activity_v1", name: "Academic League: passport activity", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_evidence_ledger"],
    on: "Learners and consented guardians can read how much the learner answered in practice, assignments, competitions and mock exams in each term. It is a record of activity, not a score.", off: "Passport activity is closed. The evidence ledger is kept." },
  { key: "flags.league_passport_growth_v1", name: "Academic League: passport growth", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_scoring_results"],
    on: "Learners and consented guardians can read the change in official overall mastery between finished terms, where an administrator has stored it.", off: "Passport growth is closed. Stored results are kept." },
  { key: "flags.league_milestones_v1", name: "Academic League: next milestones", area: "Teachers and classes", kind: "feature",
    requires: ["flags.league_hierarchy", "flags.league_badge_issuance", "flags.league_scoring_results"],
    on: "The trophy cabinet also shows learners and consented guardians which badges are locked or achievable and what to aim for next, using the learner's own confirmed badges and results.", off: "The trophy cabinet shows badges only. Nothing is deleted." },
  { key: "flags.league_badge_guide_v1", name: "Academic League: How Q-Badges work page", area: "Teachers and classes", kind: "look", screenOnly: true,
    on: "Learners and parents can read a plain explanation of Q-Badges, linked from the trophy cabinet. It reads no learner data.", off: "The badge guide and its link are hidden." },
  { key: "flags.account_menu_v1", name: "Clean menus", area: "Look and presentation", kind: "look", screenOnly: true,
    on: "The side menu shows a few headings that open and close. Your initials open one menu with Account, Academic League, Help (guides and support) and Sign out.", off: "The side menu and the separate top bar buttons stay as before." },
  { key: "flags.league_onboarding_v1", name: "Academic League: short tour for learners", area: "Teachers and classes", kind: "look", screenOnly: true,
    on: "Learners can take a six-step introduction to the League, linked from the trophy cabinet. It reads no learner data.", off: "The tour and its link are hidden." },
  { key: "flags.league_badge_notices_v1", name: "Academic League: tell learners about new badges", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance", "flags.league_trophy_cabinet_v1"],
    on: "A learner gets one notification for each Q-Badge issued to them. Nothing is sent about ranks or removed badges.", off: "No new badge notifications. Ones already sent are kept." },
  { key: "flags.league_badge_verification_v1", name: "Academic League: share and check badges", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance", "flags.league_integrity_v1"],
    on: "A guardian, or an adult learner, can share a single badge. Anyone with the link can then check it without signing in. The check never shows a name.", off: "Sharing and checking are closed. Sharing choices are kept." },
  { key: "flags.league_results_console_v1", name: "Academic League: work out results", area: "Teachers and classes", kind: "feature", requires: ["flags.league_scoring_results"],
    on: "Platform administrators can work out a term's stored results and withdraw a faulty question so it stops counting.", off: "The results console is closed. Stored results and withdrawals are kept." },
  { key: "flags.league_design_v1", name: "Academic League: the new League design", area: "Look and presentation", kind: "look", screenOnly: true,
    on: "League screens take the look of the approved League prototype: its type, colours, layouts and Q-Badge drawing.", off: "League screens look as they did before." },
  { key: "flags.league_learner_insights_v1", name: "Academic League: learners' own insights screen", area: "Teachers and classes", kind: "feature", screenOnly: true, requires: ["flags.league_dashboard_insights_v1"],
    on: "Learners get an insights screen about their own mastery, subjects, activity and badges.", off: "The learner's insights screen is closed. Parents' insights are unaffected." },
  { key: "flags.league_remark_v1", name: "Academic League: re-mark a question", area: "Teachers and classes", kind: "feature", requires: ["flags.league_results_console_v1"],
    on: "Platform administrators can correct a wrongly marked question. Stored answers are re-marked by adding a correction; history is never edited.", off: "Re-marking is closed. Corrections already made still count." },
  { key: "flags.league_subject_badges_v1", name: "Academic League: national subject badges", area: "Teachers and classes", kind: "feature", requires: ["flags.league_results_console_v1", "flags.league_badge_issuing_v1"],
    on: "Working results out also stores each subject, and administrators can issue the national subject Q-Badge.", off: "No new subject results or subject badges. Ones already stored are kept." },
  { key: "flags.league_hall_of_fame_v1", name: "Academic League: Hall of Fame", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance", "flags.league_integrity_v1", "flags.league_trophy_cabinet_v1"],
    on: "Signed-in people see the top three badge holders of finished terms. A minor appears only with consent, by initials.", off: "The Hall of Fame is hidden." },
  { key: "flags.league_special_awards_v1", name: "Academic League: special achievements", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance", "flags.league_subject_badges_v1"],
    on: "Administrators can approve rules for special achievements and give them to learners who meet them. A rule awards nothing until approved.", off: "Special achievements are hidden. Ones already given are kept." },
  { key: "flags.league_certificates_v1", name: "Academic League: badge certificates", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_verification_v1", "flags.league_trophy_cabinet_v1"],
    on: "A learner or guardian can print or save a certificate for a badge. It carries a QR code that opens the badge check.", off: "No certificates. Badges are unaffected." },
  { key: "flags.league_notices_v2", name: "Academic League: more achievement notices", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance", "flags.league_learner_insights_v1"],
    on: "Learners are told about a first official result, a personal best, new ring colours, a higher level, a closed gap and special achievements. At most five a day, and they can turn them off.", off: "None of these notices. Ones already sent are kept." },
  { key: "flags.league_enrolment_sync", name: "Academic League: keep enrolments in step", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy"],
    on: "When a learner joins a class, changes level or changes school, their League enrolment is updated automatically and the old one is kept as history.", off: "League enrolments are changed only by people. Existing ones are kept." },
  { key: "flags.league_evidence_ledger", name: "Academic League: evidence ledger", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy"],
    on: "The League's evidence record accepts new entries and administrators can review them. Nothing is ranked yet.", off: "Nothing is written to the evidence ledger and its screens are refused. Anything already recorded is kept." },
  { key: "flags.league_ledger_live", name: "Academic League: record challenge answers as they happen", area: "Teachers and classes", kind: "feature", requires: ["flags.league_evidence_ledger"],
    on: "When a learner submits a challenge, their answers are also written to the League's evidence record. A problem there never stops the submission.", off: "Submitting a challenge does not touch the evidence record. Earlier challenges can still be added by an administrator." },
  { key: "flags.league_ledger_live_attempts", name: "Academic League: record assignment, practice, sponsor and mock answers as they happen", area: "Teachers and classes", kind: "feature", requires: ["flags.league_evidence_ledger"],
    on: "When a learner submits any attempt (a teacher's assignment, practice, a sponsor competition or a mock exam), their graded answers are also written to the League's evidence record. A problem there never stops the submission.", off: "Submitting an attempt does not touch the evidence record. Earlier attempts can still be added by an administrator." },
  { key: "flags.league_response_revisions", name: "Academic League: record answers changed after feedback", area: "Teachers and classes", kind: "feature",
    on: "When a learner changes an answer after it was graded (practice shows the result at once), the change is recorded so the League can tell an independent answer from an assisted one. Normal answers record nothing. A problem there never stops the answer being saved.", off: "Nothing is recorded. Evidence added to the League's record is marked independence unknown." },

  { key: "flags.league_scoring_descriptive", name: "Academic League: descriptive metrics", area: "Teachers and classes", kind: "feature", requires: ["flags.league_evidence_ledger"],
    on: "A learner (and a guardian with consent, or an administrator) can read the figures the League's evidence supports: questions answered, correct, incorrect, unanswered, accuracy with the marks behind it, unique questions, active days. Nothing is ranked or scored.", off: "These figures are not available. The evidence record is unaffected." },

  { key: "flags.league_time_to_finish", name: "Academic League: time to finish a question", area: "Teachers and classes", kind: "feature", requires: ["flags.league_evidence_ledger"],
    on: "When an attempt is submitted, the League works out how long each answer took from the database's own clock (the gap to the previous answer, between 1 and 300 seconds), and a learner (or a guardian with consent, or an administrator) can read the figures. The browser's own timer is never used, and time never changes a score. A problem there never stops a submission or the evidence being recorded.",
    off: "No times are worked out or shown. Nothing already recorded changes." },

  { key: "flags.league_scoring_policy", name: "Academic League: scoring policy", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy"],
    on: "Administrators can create and approve the League's scoring policy (the parameters of the ranking: the sample size, coverage, time limits, subject weights). Approval needs a second administrator and an approved version never changes. Market members can read the policy that applies. No score or ranking uses it yet.",
    off: "The policy screens and functions are closed. Nothing else changes." },

  { key: "flags.league_scoring_eligibility", name: "Academic League: which evidence counts", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy"],
    on: "Administrators can see which answers would count toward a ranking under a scoring policy, and why each other answer does not (assisted, not a counted source, not independent, not a verified enrolment, a repeat of the same question). A learner can see the same for their own answers. The scoring policy also accepts four more settings. No score or ranking uses it yet.",
    off: "The eligibility functions are closed. Nothing else changes." },

  { key: "flags.league_scoring_mastery", name: "Academic League: subject mastery and QMI", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility"],
    on: "Administrators can see the quiz blueprint of a scoring policy (how many questions each topic contributes) and, for a learner, the sample of answers that would count, each subject's accuracy with its coverage, and the overall mastery index when every subject is complete. A learner can see the same for themselves. Nothing is stored or ranked and no screen shows a score yet.",
    off: "The mastery functions are closed. Nothing else changes." },

  { key: "flags.league_scoring_indices", name: "Academic League: practice, competition, coverage and growth indices", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery"],
    on: "Administrators can see, for a learner and a period, the practice index, the competition index and the coverage index beside the mastery index, and the growth between two periods (refused when the learner changed level). A learner can see the same for themselves. The scoring policy also accepts two more settings. Nothing is stored or ranked and no screen shows a score yet.",
    off: "The index functions are closed. Nothing else changes." },

  { key: "flags.league_scoring_results", name: "Academic League: stored index results", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices"],
    on: "Administrators can work out the indices of a period under an approved scoring policy and keep the results. A changed result is a new revision with a reason and the old one stays. Administrators can read the results, see them in ranking order and re-check that they still come out the same. Learners, teachers and parents see nothing yet, and nothing is published.",
    off: "The stored-results functions are closed. Nothing else changes." },

  { key: "flags.league_scoring_review", name: "Academic League: scoring dry run", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices", "flags.league_scoring_results"],
    on: "Administrators can ask what working out the indices of a term would do, as counts only: how many learners would be official or provisional, what holds them back, how many answers have no time, and what storing would add or change. Nothing is written. Learners, teachers and parents see nothing.",
    off: "The dry run is closed. Nothing else changes." },
  { key: "flags.league_curriculum_drilldown", name: "Academic League: curriculum drill-down", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery"],
    on: "Administrators can open one learner's evidence down a subject, level by level, to the learning indicator, and see counts of what the curriculum below the required subjects looks like. Nothing is written. Learners, teachers and parents see nothing.",
    off: "The curriculum drill-down is closed. Nothing else changes." },
  { key: "flags.league_curriculum_sufficiency", name: "Academic League: curriculum evidence sufficiency", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_curriculum_drilldown"],
    on: "Administrators can see, for one learner and one term, whether each part of the curriculum has enough evidence (not enough, developing or verified) and how many learning indicators below it are verified, and can set the numbers that define that, with a reason, as new dated versions. Learners, teachers and parents see nothing, and no score changes.",
    off: "The evidence sufficiency view and the thresholds are closed. Nothing else changes." },
  { key: "flags.league_curriculum_deficiency", name: "Academic League: curriculum deficiencies", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_curriculum_drilldown", "flags.league_curriculum_sufficiency"],
    on: "Administrators can see, for one learner and one term, which parts of the curriculum show a deficiency (enough evidence and a low accuracy) and which only lack evidence, what practice each one points to, and counts across learners that name nobody. Nothing is assigned or sent. Learners, teachers and parents see nothing, and no score changes.",
    off: "The deficiency views are closed. Nothing else changes." },
  { key: "flags.league_curriculum_remediation", name: "Academic League: remediation status", area: "Teachers and classes", kind: "feature", requires: ["flags.league_curriculum_deficiency"],
    on: "Administrators can refresh remediation status and review current counts.", off: "Remediation refresh and counts are closed. Recorded history is kept." },
  { key: "flags.league_curriculum_console", name: "Academic League: curriculum evidence console", area: "Teachers and classes", kind: "feature", requires: ["flags.league_curriculum_deficiency", "flags.league_curriculum_remediation"],
    on: "Platform administrators can open the read-only curriculum evidence console for synthetic or approved review data. Learners, teachers and parents see nothing, and no remediation or score is changed.", off: "The curriculum evidence console is closed. Recorded evidence and remediation history are kept." },
  { key: "flags.league_ranking_contract", name: "Academic League: ranking contract preview", area: "Teachers and classes", kind: "feature", requires: ["flags.league_scoring_results"],
    on: "Platform administrators can inspect the machine-readable ranking order and tie semantics. Nothing is published, recomputed or shown to learners.", off: "The ranking contract preview is closed. Stored results remain unchanged." },
  { key: "flags.league_eligible_ranking_preview", name: "Academic League: eligible ranking preview", area: "Teachers and classes", kind: "feature", requires: ["flags.league_ranking_contract", "flags.league_scoring_results"],
    on: "Platform administrators can inspect bounded official results for one market period and academic level. Learner identities stay as IDs and nothing is published.", off: "The eligible ranking preview is closed. Stored results remain unchanged." },
  { key: "flags.league_institutional_aggregation", name: "Academic League: institutional aggregation", area: "Teachers and classes", kind: "feature", requires: ["flags.league_eligible_ranking_preview", "flags.league_ranking_contract", "flags.league_scoring_results"],
    on: "Platform administrators can compare verified school, region and class cohorts using official stored results, participation coverage and provisional labels. Nothing is published or recomputed.", off: "Institutional aggregation is closed. Stored results remain unchanged." },
  { key: "flags.league_badge_design_v1", name: "Academic League: Q-Badge design fixtures", area: "Teachers and classes", kind: "feature",
    on: "Platform administrators can review marked Q-Badge design samples in light and dark treatments. No badge is issued, stored or shown publicly.", off: "The Q-Badge design gallery is closed. No learner-facing badge behaviour changes." },
  { key: "flags.league_badge_issuance", name: "Academic League: badge qualification and registry", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_design_v1", "flags.league_ranking_contract", "flags.league_scoring_results"],
    on: "Platform administrators can qualify and idempotently register finalized ranking awards for review. No public badge display or automatic revocation is enabled.", off: "Badge qualification and registry writes are closed. Existing historical awards are retained." },
  { key: "flags.league_badge_issuing_v1", name: "Academic League: issue badges", area: "Teachers and classes", kind: "feature", requires: ["flags.league_badge_issuance"],
    on: "Platform administrators can issue Q-Badges to the top learners of a class, school, region or the country, from the official results of a finished term.", off: "No badge can be issued from the screen. Badges already issued are kept." },
  { key: "flags.league_public_leaderboard_v1", name: "Academic League: published leaderboard", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_ranking_contract", "flags.league_scoring_results"],
    on: "Approved, consent-filtered leaderboard snapshots can be viewed through the public League page. No live raw results are exposed.", off: "The public League page is closed. Approved snapshots remain stored but are not readable publicly." },
  { key: "flags.league_integrity_v1", name: "Academic League: integrity and review requests", area: "Teachers and classes", kind: "feature", requires: ["flags.league_hierarchy", "flags.league_evidence_ledger"],
    on: "Platform administrators get a review queue and can place holds that stop a badge being issued or a leaderboard being approved or published. A learner or consented guardian can ask for a review of their own result or badge.", off: "The queue and review requests are closed and holds are not enforced. Records already made are kept." },

  // Payments and selling
  { key: "flags.buy_coins_enabled", name: "Buy Coins", area: "Payments and selling", kind: "payments",
    on: "People can start a Coin purchase.", off: "Buying Coins is closed. Balances are kept and can still be spent." },
  { key: "flags.student_self_pay", name: "Learners pay for themselves", area: "Payments and selling", kind: "payments", requires: ["flags.buy_coins_enabled"],
    on: "Learners can pay online for themselves.", off: "Learners cannot pay; a parent, sponsor or school pays for them." },
  { key: "flags.marketplace", name: "Marketplace", area: "Payments and selling", kind: "payments",
    on: "Teachers sell question sets and buyers can buy them.", off: "The Marketplace shows nothing and sales are refused. Purchases already made stay usable." },
  { key: "flags.affiliates", name: "Affiliate programme", area: "Payments and selling", kind: "payments",
    on: "People apply as affiliates, share referral codes and earn commission.", off: "Applications and new commission stop. Earned commission is kept." },
  { key: "flags.affiliate_payouts", name: "Affiliate payouts", area: "Payments and selling", kind: "payments", requires: ["flags.affiliates"],
    on: "Affiliates may request payouts.", off: "Payout requests are closed. What is owed is kept." },

  // Staff and partners
  { key: "flags.staff_access", name: "Staff access", area: "Staff and partners", kind: "feature",
    on: "A super admin gives colleagues connected admin workflows by email, and their menu follows.", off: "Given workflows stop working and the Staff access page is hidden. Assignments are kept." },
  { key: "flags.partner_access_gateway_v1", name: "Partner gateway", area: "Staff and partners", kind: "feature",
    on: "Partner licences, partner sign-in and the partner API are open.", off: "Partner access stops at once. Contracts and seats are kept." },
  { key: "flags.social_channels", name: "Social channels", area: "Staff and partners", kind: "feature",
    on: "The Follow QuizBox corner shows the channels managed in Admin > Social channels.", off: "The app shows its built-in list of channels." },
  { key: "flags.careers", name: "Careers", area: "Staff and partners", kind: "feature",
    on: "The public careers page, footer link and job applications are open.", off: "The careers page and link are hidden. Applications are kept." },

  // Look and presentation (screens only)
  { key: "flags.q_insignia_subject_cards_v02", name: "Subject photo cards", area: "Look and presentation", kind: "look", screenOnly: true,
    on: "Subjects show as photo cards.", off: "Subjects show as the earlier chips and lists. Nothing is lost." },
  { key: "flags.q_insignia_concept_photos", name: "Concept photos (review only)", area: "Look and presentation", kind: "look", screenOnly: true, requires: ["flags.q_insignia_subject_cards_v02"],
    on: "Photo cards may use photos not yet approved. Never on in Production until the photos are cleared.", off: "Only approved photos are shown." },
  { key: "flags.design_v02_help", name: "New Help page design", area: "Look and presentation", kind: "look", screenOnly: true,
    on: "The Help page uses the new presentation.", off: "The Help page uses the earlier presentation." },
];

export type SettingRow = { key: string; value: unknown; description?: string | null; updated_at?: string | null };

export type SwitchState = SwitchInfo & {
  installed: boolean;     // a row exists in this database
  value: boolean | null;  // null when not installed or not a true/false value
  updatedAt: string | null;
  canChange: boolean;
};

const byKey = new Map(FEATURE_SWITCHES.map((s) => [s.key, s]));
export const switchInfo = (key: string): SwitchInfo | undefined => byKey.get(key);

// A readable name for a switch the list does not know yet: "flags.new_thing_v2" becomes "New thing v2".
export function nameFromKey(key: string): string {
  const words = key.replace(/^flags\./, "").replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

// The known list, plus every switch found in the database, with what the database says about each.
export function buildSwitchList(rows: SettingRow[]): SwitchState[] {
  const found = new Map(rows.filter((r) => r.key.startsWith("flags.")).map((r) => [r.key, r]));
  const known: SwitchState[] = FEATURE_SWITCHES.map((s) => {
    const row = found.get(s.key);
    const value = row && typeof row.value === "boolean" ? row.value : null;
    return { ...s, installed: !!row, value, updatedAt: row?.updated_at ?? null, canChange: !!row || !!s.screenOnly };
  });
  const others: SwitchState[] = [...found.values()].filter((r) => !byKey.has(r.key)).sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({
    key: r.key, name: nameFromKey(r.key), area: "Other switches", kind: "feature",
    on: r.description?.trim() || "No description saved for this switch.", off: "The feature behind it is switched off.",
    installed: true, value: typeof r.value === "boolean" ? r.value : null, updatedAt: r.updated_at ?? null, canChange: true,
  }));
  return [...known, ...others];
}

// Why a change should not go ahead (empty when it can), and what else it affects.
export function checkChange(target: SwitchState, turnOn: boolean, all: SwitchState[]): { blocked: string[]; affects: string[] } {
  const on = (key: string) => all.find((s) => s.key === key)?.value === true;
  const nameOf = (key: string) => all.find((s) => s.key === key)?.name ?? nameFromKey(key);
  const blocked: string[] = [];
  if (!target.canChange) blocked.push("This feature is not installed on this database yet. Its migrations must be applied first.");
  if (turnOn) for (const need of target.requires ?? []) if (!on(need)) blocked.push(`Turn on "${nameOf(need)}" first.`);
  const affects = turnOn ? [] : all.filter((s) => s.value === true && (s.requires ?? []).includes(target.key)).map((s) => s.name);
  return { blocked, affects };
}

export const needsExtraCare = (s: SwitchInfo) => s.kind === "payments" || s.kind === "safety";
