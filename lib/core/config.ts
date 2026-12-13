import type { MasteryInputs, MasteryResult } from "@/lib/learning/mastery";
import { calculateMastery } from "@/lib/learning/mastery";

// Typed view over public.platform_settings. Keys mirror the migration seed; unknown keys are rejected client-side.
export const FEATURE_FLAGS = [
  "student_self_pay", "paid_challenges", "offline_learning", "guardian_consent_required", "sponsor_consent_required", "buy_coins_enabled",
  // Q-Insignia Knowledge Window v0.2 pilot: subject photo cards replace the subject chips/lists (presentation only; data and
  // business logic are unchanged, so turning it off restores the previous subject UI with nothing lost).
  "q_insignia_subject_cards_v02",
  // Lets the pilot show photos whose registry status is still "concept" (review/staging only). Never on in production until
  // the owner approves the assets and rights are cleared.
  "q_insignia_concept_photos",
  // Canvas 11 public Help presentation; no activation migration is included.
  "design_v02_help",
  // Teachers can repeat an assignment every week; learners get a due-soon reminder. Closed in the database until the owner turns it on.
  "repeat_assignments",
  // A teacher can edit their own name, school, subjects and grades taught. Closed in the database until the owner turns it on.
  "teacher_profile_edit",
  // Parents and guardians run a Family workspace: link children, give them work, and buy coins and subscriptions for them. Closed in the database until the owner turns it on.
  "family_workspace",
  // Mock exams: teachers and verified sponsors build cumulative exams from several years, assign them to classes, read results, export them, and (teachers) sell them on the Marketplace. Closed in the database until the owner turns it on.
  "mock_exams",
  // Inter-school competitions (menu and screens), their public campaign pages, sponsorship billing and certificates. Closed in the database until the owner turns them on.
  "interschool", "interschool_public", "interschool_sponsorship", "interschool_certificates",
  // Inter-school weekly series screen, and the prize ledger screens (rules, winners, claims). Closed in the database until the owner turns them on.
  "interschool_series", "interschool_prizes",
  // Academic League setup screen for administrators (regions, school links, terms, enrolment of existing learners). Closed in the database until the owner turns it on.
  "league_hierarchy",
  // Administrator-only curriculum evidence console. Closed until the owner enables the reviewed slice.
  "league_curriculum_console",
  "league_ranking_contract",
  "league_eligible_ranking_preview",
  "league_institutional_aggregation",
  // Administrator-only Q-Badge design review. This never issues or publishes a badge.
  "league_badge_design_v1",
  // Administrator-controlled badge qualification and credential registry. No public award display by itself.
  "league_badge_issuance",
  // Public Academic League leaderboard projections. Snapshots are explicitly approved and published; the default stays closed.
  "league_public_leaderboard_v1",
  // Authorized learner/guardian Academic League insights. The database also requires the underlying evidence and scoring flags.
  "league_dashboard_insights_v1",
  // Verified school-staff aggregate Academic League insights; no learner-level rows are exposed.
  "league_school_dashboard_v1",
  // Assigned-class teacher Academic League insights; the database enforces class ownership.
  "league_teacher_dashboard_v1",
  // Learner trophy cabinet: the learner's own badge history, read only. The database also requires the hierarchy and badge registry flags.
  "league_trophy_cabinet_v1",
  // Learner academic passport (level and school history, highest badges), read only. The database also requires the hierarchy and badge registry flags.
  "league_academic_passport_v1",
  // Subject mastery history in the passport, from stored official results of closed periods. The database also requires the hierarchy and stored-results flags.
  "league_passport_mastery_v1",
  // Practice, assignment, competition and mock exam activity in the passport, from the evidence ledger. The database also requires the hierarchy and evidence ledger flags.
  "league_passport_activity_v1",
  // Growth between finished terms in the passport, from stored official growth results. The database also requires the hierarchy and stored-results flags.
  "league_passport_growth_v1",
  // Next milestones and locked or achievable badges on the trophy cabinet, read only. The database also requires the hierarchy, badge registry and stored-results flags.
  "league_milestones_v1",
  // Integrity review queue, holds and learner or guardian review requests. The database also requires the hierarchy and evidence ledger flags.
  "league_integrity_v1",
  // The static "How Q-Badges work" page and its link from the trophy cabinet. Screens only: no database part.
  "league_badge_guide_v1",
  // Clean menus: a grouped side menu and one dropdown at the top right for account, Academic League and help links. Screens only: no database part.
  "account_menu_v1",
  // Administrators issue badges from stored results. The database also requires the badge registry switches.
  "league_badge_issuing_v1",
  // The six-step introduction to the League and its link on the trophy cabinet. Screens only: no database part.
  "league_onboarding_v1",
  // A notice to the learner when a badge is issued. Written by the database.
  "league_badge_notices_v1",
  // Sharing single badges and the public check of a shared credential.
  "league_badge_verification_v1",
  // Administrators work results out and withdraw faulty questions from the application.
  "league_results_console_v1",
  // The look of the supplied League prototype on League screens. Screens only: no database part.
  "league_design_v1",
  // The learner's own insights screen. The database also requires the dashboard insights switches.
  "league_learner_insights_v1",
  // Administrators re-mark a question with a corrected answer.
  "league_remark_v1",
  // Stored subject results and the national subject badge.
  "league_subject_badges_v1",
  // The Hall of Fame of championship badge holders.
  "league_hall_of_fame_v1",
  // Special achievements. Each rule also needs approval before it awards anything.
  "league_special_awards_v1",
  // Learners download a certificate, with a QR code, for a badge.
  "league_certificates_v1",
  // Notices about results, ring colours, resolved weaknesses and special achievements.
  "league_notices_v2",
] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];
export type FlagMap = Record<FeatureFlag, boolean>;

// Failing closed: until settings load, nothing optional is on.
export const DEFAULT_FLAGS: FlagMap = {
  student_self_pay: false, paid_challenges: false, offline_learning: false, guardian_consent_required: false, sponsor_consent_required: true, buy_coins_enabled: false,
  q_insignia_subject_cards_v02: false, q_insignia_concept_photos: false,
  design_v02_help: false, repeat_assignments: false, teacher_profile_edit: false, family_workspace: false, mock_exams: false,
  interschool: false, interschool_public: false, interschool_sponsorship: false, interschool_certificates: false, interschool_series: false, interschool_prizes: false, league_hierarchy: false, league_curriculum_console: false, league_ranking_contract: false, league_eligible_ranking_preview: false, league_institutional_aggregation: false, league_badge_design_v1: false, league_badge_issuance: false, league_public_leaderboard_v1: false, league_dashboard_insights_v1: false, league_school_dashboard_v1: false, league_teacher_dashboard_v1: false, league_trophy_cabinet_v1: false, league_academic_passport_v1: false, league_passport_mastery_v1: false, league_passport_activity_v1: false, league_passport_growth_v1: false, league_milestones_v1: false, league_integrity_v1: false, league_badge_guide_v1: false, league_badge_issuing_v1: false, league_onboarding_v1: false, league_badge_notices_v1: false, league_badge_verification_v1: false, league_results_console_v1: false, account_menu_v1: false,
  league_design_v1: false, league_learner_insights_v1: false, league_remark_v1: false, league_subject_badges_v1: false, league_hall_of_fame_v1: false, league_special_awards_v1: false, league_certificates_v1: false, league_notices_v2: false,
};

export function flagsFromSettings(rows: Array<{ key: string; value: unknown }>): FlagMap {
  const flags = { ...DEFAULT_FLAGS };
  for (const row of rows) {
    const name = row.key.startsWith("flags.") ? row.key.slice(6) : "";
    if ((FEATURE_FLAGS as readonly string[]).includes(name) && typeof row.value === "boolean") flags[name as FeatureFlag] = row.value;
  }
  return flags;
}

// ---- Proficiency: bands are data (curriculum settings), not code. -------------------------------------------------
export type ProficiencyBand = { code: string; label: string; min: number };
export const GHANA_CCP_BANDS: readonly ProficiencyBand[] = Object.freeze([
  { code: "highly_proficient", label: "Highly Proficient", min: 80 },
  { code: "proficient", label: "Proficient", min: 68 },
  { code: "approaching_proficiency", label: "Approaching Proficiency", min: 54 },
  { code: "developing", label: "Developing", min: 40 },
  { code: "emerging", label: "Emerging", min: 0 },
]);

export function parseBands(value: unknown): readonly ProficiencyBand[] {
  const bands = (value as { bands?: ProficiencyBand[] } | null)?.bands;
  const valid = Array.isArray(bands) && bands.length > 0 && bands.every((b) => b && typeof b.label === "string" && typeof b.code === "string" && Number.isFinite(b.min));
  if (!valid || !bands!.some((b) => b.min <= 0)) return GHANA_CCP_BANDS; // a config without a floor band would leave scores unclassified
  return [...bands!].sort((a, b) => b.min - a.min);
}

export function classifyByBands(percentage: number, bands: readonly ProficiencyBand[] = GHANA_CCP_BANDS): ProficiencyBand {
  const score = Number.isFinite(percentage) ? percentage : 0;
  return bands.find((band) => score >= band.min) ?? bands[bands.length - 1];
}

// ---- Mastery: QuizBox states behind a replaceable strategy. The algorithm is intentionally not fixed here. ---------
export type QuizBoxMasteryState = "not_started" | "introduced" | "developing" | "secure" | "strong";
export interface MasteryStrategy { readonly id: string; evaluate(input: MasteryInputs): { score: number; state: QuizBoxMasteryState } }

// Adapter over the existing calculator so current behaviour is preserved while the vocabulary becomes the QuizBox one.
const LEGACY_TO_STATE: Record<MasteryResult["state"], QuizBoxMasteryState> = {
  "Not Started": "not_started", Learning: "introduced", Developing: "developing", "Needs Review": "developing", Proficient: "secure", Mastered: "strong",
};
export const legacyMasteryStrategy: MasteryStrategy = {
  id: "legacy-weighted-v1",
  evaluate(input) { const result = calculateMastery(input); return { score: result.score, state: LEGACY_TO_STATE[result.state] }; },
};
