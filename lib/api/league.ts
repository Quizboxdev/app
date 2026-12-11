import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isNetworkFailure, NETWORK_ERROR_MESSAGE } from "@/lib/errors";
import { leagueMessage, type BackfillPreview } from "@/lib/league/text";

// Browser calls to the Academic League database functions (slices A and B of Phase 01). The database decides who may do what; this only asks and shows.
export class LeagueError extends Error { constructor(message: string, readonly code: string) { super(message); } }
const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
  if (error) {
    if (isNetworkFailure(error.message)) throw new LeagueError(NETWORK_ERROR_MESSAGE, "NETWORK");
    throw new LeagueError(leagueMessage(error.message), /\b(QB_FEATURE_DISABLED|LG_[A-Z_]+)\b/.exec(error.message)?.[1] ?? "");
  }
  return data as T;
};

export type District = { id: string; key: string; name: string };
export type Region = { id: string; key: string; name: string; districts: District[] };
export type Period = { id: string; academic_year: string; term: number; starts_on: string; ends_on: string };
export type GeoPreview = {
  schools_to_map: number; schools_without_region_text: number;
  regions: Array<{ key: string; name: string; schools: number; spellings: number; exists: boolean }>;
  districts: Array<{ region_key: string; key: string; name: string; schools: number; spellings: number }>;
};
export type GeoApplied = { regions_created: number; districts_created: number; schools_mapped: number };
export type Backfilled = { created: number; remaining: number };
export type Reconcile = { current_enrolments: number; counts: Record<string, number>; examples: Record<string, string[]> };

export const regions = (market: string) => rpc<Region[]>("league_regions", { p_market: market });
export const createRegion = (market: string, name: string) => rpc<Region>("league_region_create", { p_market: market, p_name: name });
export const createDistrict = (region: string, name: string) => rpc<District>("league_district_create", { p_region: region, p_name: name });
export const geoPreview = (market: string) => rpc<GeoPreview>("league_geo_preview", { p_market: market });
export const geoApply = (market: string) => rpc<GeoApplied>("league_geo_apply", { p_market: market, p_confirm: true });
export const periods = (market: string) => rpc<Period[]>("league_periods", { p_market: market });
export const createPeriod = (market: string, year: string, term: number, startsOn: string, endsOn: string) =>
  rpc<Period>("league_period_create", { p_market: market, p_academic_year: year, p_term: term, p_starts_on: startsOn, p_ends_on: endsOn });
export const backfillPreview = (market: string) => rpc<BackfillPreview>("league_backfill_preview", { p_market: market });
export const backfillApply = (market: string, limit = 500) => rpc<Backfilled>("league_backfill_apply", { p_market: market, p_confirm: true, p_limit: limit });
export const reconcileReport = (market: string) => rpc<Reconcile>("league_reconcile_report", { p_market: market });

// Slice D: the school-staff roster and the four enrolment changes. The database decides who may do what (verified staff of the school, or an administrator).
export type RosterStatus = "ENROLLED" | "NOT_ENROLLED" | "ELSEWHERE";
export type SchoolChoice = { id: string; name: string; market_id: string | null; is_staff: boolean };
export type RosterEnrolment = { level_code: string; section: string | null; class_id: string | null; class_name: string | null; verification: string; source: string; valid_from: string };
export type RosterLearner = { learner_user_id: string; name: string; is_member: boolean; status: RosterStatus; enrolment: RosterEnrolment | null; suggested_level: string | null };
export type RosterLevel = { code: string; label: string; sequence_no: number };
export type RosterClass = { id: string; name: string; level_code: string | null };
export type Roster = {
  school: { id: string; name: string; market_id: string | null };
  counts: { total: number; enrolled: number; not_enrolled: number; elsewhere: number };
  learners: RosterLearner[]; classes: RosterClass[]; levels: RosterLevel[];
};
export type EnrolInput = { learner: string; school: string; level: string; classId?: string | null; section?: string | null; from?: string | null };
export type PromoteInput = { learner: string; toLevel: string; classId?: string | null; section?: string | null; on?: string | null };
export type TransferInput = { learner: string; school: string; classId?: string | null; level?: string | null; section?: string | null; on?: string | null };
export const ROSTER_PAGE = 200;

const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export const mySchools = () => rpc<SchoolChoice[]>("league_my_schools");
export const schoolRoster = (school: string, offset = 0, limit = ROSTER_PAGE) => rpc<Roster>("league_school_roster", { p_institution: school, p_limit: limit, p_offset: offset });
export const enrol = (i: EnrolInput) =>
  rpc("league_enrol", { p_learner: i.learner, p_institution: i.school, p_class: blank(i.classId), p_level: i.level, p_section: blank(i.section), p_from: blank(i.from) });
export const promote = (i: PromoteInput) =>
  rpc("league_promote", { p_learner: i.learner, p_to_level: i.toLevel, p_section: blank(i.section), p_class: blank(i.classId), p_on: blank(i.on) });
export const transfer = (i: TransferInput) =>
  rpc("league_transfer", { p_learner: i.learner, p_institution: i.school, p_class: blank(i.classId), p_level: blank(i.level), p_section: blank(i.section), p_on: blank(i.on) });
export const endEnrolment = (learner: string, reason: "WITHDRAWN" | "CORRECTION", on?: string | null) =>
  rpc("league_end_enrolment", { p_learner: learner, p_reason: reason, p_on: blank(on) });

// Slice M: the scoring policy as text and the scoring dry run (administrators only; counts only, nothing is written or shown to a learner).
export type PolicyVersion = { version_id: string; version_no: number; status: string; effective_from: string | null; content_hash: string | null; parameters: Record<string, unknown> };
export type PolicyEntry = { policy_id: string; code: string; name: string; retired_on: string | null; versions: PolicyVersion[] };
export type PolicyCheck = { version_id: string; status: string; problems: Array<{ code: string }>; subjects: Array<Record<string, unknown>> | null };
export type IndexCounts = {
  learners: number; official: number; provisional: number; refused: number;
  counted_answers?: number; untimed_answers?: number; learners_with_untimed_answers?: number; eligible_rows?: number; not_eligible_rows?: number;
  missing_subject_counts?: Record<string, number>; reason_counts?: Record<string, number>;
};
export type WouldStore = { available: true; new: number; revised: number; unchanged: number; not_stored: number; needs_reason: boolean } | { available: false; reason: string };
export type DryRun = {
  version_id: string; version_no?: number; version_status: string; content_hash?: string; period_id?: string; baseline_period_id?: string | null; writes_nothing: true;
  problems: Array<{ code: string; field?: string | null }>; content_problems?: Array<{ code: string }>;
  learners_total?: number; learners_checked?: number; sampled?: boolean;
  indices?: Record<string, IndexCounts>; would_store?: WouldStore;
  blueprint?: Array<{ subject_node_id: string; title: string; weight: number; topics: number; required_questions: number; reachable_questions: number; can_reach_threshold: boolean }>;
};
export const policyList = (market: string) => rpc<PolicyEntry[]>("league_policy_list", { p_market: market });
export const policyCheck = (version: string) => rpc<PolicyCheck>("league_policy_dry_run", { p_version: version });
export const scoringDryRun = (version: string, period: string, baseline?: string | null, limit?: number | null) =>
  rpc<DryRun>("league_scoring_dry_run", { p_version: version, p_period: period, p_baseline_period: blank(baseline), p_limit: limit && limit > 0 ? Math.floor(limit) : null });

export type InstitutionalScope = "REGION" | "SCHOOL" | "CLASS";
export type InstitutionalRow = {
  rank: number;
  group_id: string;
  group_name: string;
  eligible_count: number;
  participant_count: number;
  participation_pct: number;
  average_value: number | null;
  qualification_status: "QUALIFIED" | "PROVISIONAL";
  school_count: number;
};
export type InstitutionalReport = {
  market_id: string;
  period_id: string;
  policy_version_id: string;
  index: string;
  level_code: string;
  scope: InstitutionalScope;
  region_id: string | null;
  minimum_cohort: number;
  minimum_participation_pct: number;
  eligible_count: number;
  groups_available: number;
  rows_returned: number;
  rows: InstitutionalRow[];
};
export const institutionalPreview = (version: string, period: string, index: string, levelCode: string, scope: InstitutionalScope, region?: string | null, limit = 50) =>
  rpc<InstitutionalReport>("league_results_institutional_preview", {
    p_version: version, p_period: period, p_index: index, p_level_code: levelCode, p_scope: scope, p_region: blank(region), p_limit: Math.min(100, Math.max(1, Math.floor(limit))),
  });

export type EligiblePreview = {
  market_id: string;
  period_id: string;
  policy_version_id: string;
  index: string;
  level_code: string;
  eligible_count: number;
  rows: Array<{ rank: number; learner_user_id: string; value: number; total_seconds: number | null; completed_at: string | null; shared: boolean; revision_no: number }>;
  display_identity: "ADMIN_ONLY_ID";
  publication: "NOT_PUBLISHED";
};
export const eligiblePreview = (version: string, period: string, index: string, levelCode: string, limit = 50) =>
  rpc<EligiblePreview>("league_results_eligible_preview", { p_version: version, p_period: period, p_index: index, p_level_code: levelCode, p_limit: Math.min(100, Math.max(1, Math.floor(limit))) });

export type PublicMarket = { id: string; name: string };
export type PublicLeaderboardRow = { rank: number; display_name: string; value: number | null; shared: boolean; rank_movement: number | null; badge_code: string | null };
export type PublicLeaderboard = {
  published: boolean; market_id: string; period_id?: string; category: string; level_code: string;
  methodology_version?: string; eligible_count?: number; published_at?: string; rows: PublicLeaderboardRow[];
};
export type PublicMyRank = { visible: boolean; published?: boolean; rank?: number; display_name?: string; value?: number | null; shared?: boolean; rank_movement?: number | null; badge_code?: string | null; eligible_count?: number };

// Phase 08: public readers only see an approved snapshot projection. They never read index_results directly.
export const publicMarkets = () => rpc<PublicMarket[]>("league_public_markets");
export const publicLeaderboard = (market: string, levelCode: string, category: string, limit = 40) =>
  rpc<PublicLeaderboard>("league_public_leaderboard", { p_market: market, p_level_code: levelCode, p_category: category, p_limit: Math.min(40, Math.max(1, Math.floor(limit))) });
export const publicMyRank = (market: string, levelCode: string, category: string) =>
  rpc<PublicMyRank>("league_public_my_rank", { p_market: market, p_level_code: levelCode, p_category: category });

// Phase 08, administrators only: the snapshot lifecycle and the two reads the publication screen needs.
export type PublicationItem = {
  snapshot_id: string; status: "DRAFT" | "APPROVED" | "PUBLISHED" | "RETIRED"; category: string; level_code: string; academic_year: string; term: number; policy_version_no: number;
  eligible_count: number; row_count: number; notes: string | null; created_at: string; approved_at: string | null; published_at: string | null; created_by_me: boolean; approved_by_creator: boolean | null;
};
export type PublicationRows = { snapshot_id: string; status: string; rows: Array<Omit<PublicLeaderboardRow, "badge_code">> };
export const publicationList = (market: string) => rpc<PublicationItem[]>("league_publication_list", { p_market: market });
export const publicationRows = (snapshot: string) => rpc<PublicationRows>("league_publication_rows", { p_snapshot: snapshot });
export const publicationPrepare = (version: string, period: string, levelCode: string, category: string, notes: string) =>
  rpc<{ snapshot_id: string }>("league_publication_prepare", { p_version: version, p_period: period, p_level_code: levelCode, p_category: category, p_notes: blank(notes) });
export const publicationApprove = (snapshot: string) => rpc<{ snapshot_id: string }>("league_publication_approve", { p_snapshot: snapshot });
export const publicationPublish = (snapshot: string) => rpc<{ snapshot_id: string }>("league_publication_publish", { p_snapshot: snapshot });

export const publicationRetire = (snapshot: string, reason: string) => rpc<{ snapshot_id: string }>("league_publication_retire", { p_snapshot: snapshot, p_reason: reason });
export const badgeRevoke = (award: string, reason: string) => rpc<{ id: string }>("league_badge_revoke", { p_award: award, p_reason: reason });

// Phase 10: sharing single badges, and the public check of a shared credential (it never says whose it is).
export type BadgeSharing = { may_share: boolean; awards: Array<{ award_id: string; credential_id: string; badge: string; rank: number; status: string; shared: boolean }> };
export type BadgeCheck = { found: false } | { found: true; status: "VALID" | "REVOKED" | "REPLACED"; credential_id: string; badge: string; material: string; rank: number; group_size: number; academic_year: string | null; term: number | null; market: string; awarded_on: string };
export const badgeSharing = (learner: string) => rpc<BadgeSharing>("league_badge_sharing", { p_learner: learner });
export const badgeShare = (award: string, shared: boolean) => rpc<{ shared: boolean }>("league_badge_share", { p_award: award, p_shared: shared });
export const badgeVerify = (credential: string) => rpc<BadgeCheck>("league_badge_verify", { p_credential: credential });

// Administrators only: work stored results out a few learners at a time, and withdraw a faulty question from the evidence.
export type ResultsRun = { version_id: string; period_id: string; market: string; policy: string; version_no: number; academic_year: string; term: number; finished: boolean; learners: number; learners_with_results: number; last_worked_out: string | null };
export type ResultsBatch = { learners: number; inserted: number; unchanged: number; next: string | null };
export type QuestionImpact = { answers: number; to_withdraw: number; learners: number; terms: Array<{ period_id: string; academic_year: string; term: number; answers: number }> };
export const resultsRuns = () => rpc<ResultsRun[]>("league_results_runs");
export const resultsComputeBatch = (version: string, period: string, after: string | null, reason: string) => rpc<ResultsBatch>("league_results_compute_batch", { p_version: version, p_period: period, p_after: after, p_reason: blank(reason) });
export const questionImpact = (question: string) => rpc<QuestionImpact>("league_question_impact", { p_question: question });
export const questionWithdraw = (question: string, reason: string, expected: number) => rpc<{ withdrawn: number }>("league_question_withdraw", { p_question: question, p_reason: reason, p_expected: expected });

// Phase 07, administrators only: issue badges from stored results. The database ranks; the browser only names the term and group.
export type BadgeRunScope = "CLASS" | "SCHOOL" | "REGION" | "NATIONAL_OVERALL";
export type BadgeRunOption = { version_id: string; period_id: string; index: string; level_code: string; market: string; academic_year: string; term: number; policy: string; version_no: number };
export type BadgeRunGroup = { id: string; name: string; cohort: number };
export type BadgeRunPreview = {
  definition_key: string; badge: string; material: string; cohort: number; minimum_cohort: number; maximum_rank: number; fingerprint: string; awards_not_matching: number;
  rows: Array<{ name: string | null; rank: number; shared: boolean; credential_id: string | null; award_status: string | null; award_rank: number | null; held?: boolean }>;
};
const runArgs = (o: BadgeRunOption, scope: BadgeRunScope) => ({ p_version: o.version_id, p_period: o.period_id, p_index: o.index, p_level_code: o.level_code, p_scope: scope });
export const badgeRunOptions = () => rpc<BadgeRunOption[]>("league_badge_run_options");
export const badgeRunGroups = (o: BadgeRunOption, scope: BadgeRunScope) => rpc<BadgeRunGroup[]>("league_badge_run_groups", runArgs(o, scope));
export const badgeRunPreview = (o: BadgeRunOption, scope: BadgeRunScope, group: string | null) => rpc<BadgeRunPreview>("league_badge_run_preview", { ...runArgs(o, scope), p_group: group });
export const badgeRunIssue = (o: BadgeRunOption, scope: BadgeRunScope, group: string | null, fingerprint: string) =>
  rpc<{ issued: number; already: number; held: number }>("league_badge_run_issue", { ...runArgs(o, scope), p_group: group, p_fingerprint: fingerprint });

// Phase 09: one authorized, aggregate learner/guardian insights contract. The
// browser never reads the League evidence or result tables directly.
export type DashboardPeriod = Period & { market_id: string };
export type LeagueDashboard = {
  authorized: boolean;
  ready: boolean;
  reason?: string | null;
  learner_user_id?: string;
  period?: DashboardPeriod;
  policy_code?: string | null;
  baseline_period_id?: string | null;
  metrics?: Record<string, unknown>;
  time?: Record<string, unknown>;
  mastery?: Record<string, unknown> | null;
  indices?: Record<string, unknown> | null;
  growth?: Record<string, unknown> | null;
};

export const dashboardPeriods = (learner: string) =>
  rpc<DashboardPeriod[]>("league_dashboard_periods", { p_learner: learner });
export const dashboardFor = (learner: string, period: string, policyCode?: string | null) =>
  rpc<LeagueDashboard>("league_dashboard_for", { p_learner: learner, p_period: period, p_policy_code: policyCode ?? null });

// Phase 10 slice A: the learner's own badge history. Read only; the database decides who may read it.
export type TrophyState = "ACTIVE" | "ARCHIVED" | "REVOKED" | "SUPERSEDED";
export type Trophy = {
  id: string;
  credential_id: string;
  definition_key: string;
  label: string;
  scope: string;
  material: "BRONZE" | "SILVER" | "GOLD" | "DIAMOND";
  rank_band: string;
  rank: number;
  rank_colours: string[];
  championship_stars: number;
  achievement_category: string;
  level_code: string;
  subject_code: string | null;
  eligible_cohort: number;
  awarded_at: string;
  state: TrophyState;
  period: { id: string; academic_year: string; term: number } | null;
};
export type TrophyCabinet = {
  authorized: boolean;
  learner_user_id?: string;
  counts: { total: number; active: number; archived: number; revoked: number; superseded: number } | null;
  trophies: Trophy[];
};
export const trophyCabinet = (learner: string, limit = 200) =>
  rpc<TrophyCabinet>("league_trophy_cabinet", { p_learner: learner, p_limit: limit });

// Phase 10 slice C: the academic passport, first part (level and school history, highest finalized badge per scope). Read only.
export type PassportLevel = { id: string; level_code: string; section: string | null; school: string | null; valid_from: string; valid_to: string | null; current: boolean; verification: "VERIFIED" | "SELF_DECLARED" | "RECONSTRUCTED"; end_reason: "TRANSFER" | "PROMOTION" | "WITHDRAWN" | "CORRECTION" | null };
export type PassportBest = { scope: string; label: string; material: "BRONZE" | "SILVER" | "GOLD" | "DIAMOND"; rank: number; eligible_cohort: number; level_code: string; subject_code: string | null; awarded_at: string; period: { academic_year: string; term: number } | null };
export type AcademicPassport = {
  authorized: boolean;
  learner_user_id?: string;
  counts: { enrolments: number; schools: number; finalized_badges: number } | null;
  levels: PassportLevel[];
  highest_by_scope: PassportBest[];
};
export const academicPassport = (learner: string) => rpc<AcademicPassport>("league_academic_passport", { p_learner: learner });

export type PassportMasterySubject = { title: string; weight: number | null; status: "OFFICIAL" | "PROVISIONAL"; mastery: number | null; accuracy_pct: number | null; coverage_pct: number | null; counted_questions: number | null; required_questions: number | null };
export type PassportMasteryPeriod = { period: { academic_year: string; term: number }; qmi: { value: number; computed_at: string }; subjects: PassportMasterySubject[] };
export type PassportMastery = { authorized: boolean; learner_user_id?: string; counts: { periods: number; subjects: number } | null; periods: PassportMasteryPeriod[] };
export const passportMastery = (learner: string) => rpc<PassportMastery>("league_passport_mastery", { p_learner: learner });

export type ActivityStream = "PRACTICE" | "ASSIGNMENT" | "COMPETITION" | "MOCK";
export type PassportActivityStream = { stream: ActivityStream; answered: number; correct: number; incorrect: number; unanswered: number; accuracy_pct: number | null; active_days: number };
export type PassportActivity = { authorized: boolean; learner_user_id?: string; counts: { answers: number; active_days: number } | null; periods: Array<{ period: { academic_year: string; term: number } | null; streams: PassportActivityStream[] }> };
export const passportActivity = (learner: string) => rpc<PassportActivity>("league_passport_activity", { p_learner: learner });

export type PassportGrowthTerm = { academic_year: string; term: number };
export type PassportGrowthRow = { period: PassportGrowthTerm; baseline_period: PassportGrowthTerm; change: number; baseline_value: number | null; current_value: number | null; computed_at: string };
export type PassportGrowth = { authorized: boolean; learner_user_id?: string; counts: { comparisons: number } | null; growth: PassportGrowthRow[] };
export const passportGrowth = (learner: string) => rpc<PassportGrowth>("league_passport_growth", { p_learner: learner });

// Phase 10 slice H: locked and achievable badges and the next milestones. Read only; the database decides all of it.
export type LeagueBadgeProgress = { definition_key: string; label: string; scope: string; material: "BRONZE" | "SILVER" | "GOLD" | "DIAMOND"; state: "EARNED" | "ACHIEVABLE" | "LOCKED"; reason: string | null; best_rank: number | null; minimum_cohort: number; maximum_rank: number };
export type LeagueMilestone = {
  code: "FIRST_OFFICIAL_RANKING" | "FIRST_BADGE" | "ENTER_TOP_40" | "UNLOCK_YELLOW" | "UNLOCK_GREEN" | "UNLOCK_BLUE" | "REACH_TOP_3" | "REACH_FIRST" | "IMPROVE_TOPIC" | "PERSONAL_BEST";
  definition_key?: string; label?: string; scope?: string; material?: LeagueBadgeProgress["material"]; target_rank?: number; best_rank?: number | null; minimum_cohort?: number;
  topic?: string; value?: number; period?: { academic_year: string; term: number };
};
export type LeagueMilestones = { authorized: boolean; learner_user_id?: string; level_code?: string | null; counts: { earned: number; achievable: number; locked: number } | null; badges: LeagueBadgeProgress[]; milestones: LeagueMilestone[]; next: LeagueMilestone | null };
export const leagueMilestones = (learner: string) => rpc<LeagueMilestones>("league_milestones", { p_learner: learner });

export type SchoolDashboard = {
  authorized: boolean;
  school: { id: string; name: string };
  period: DashboardPeriod;
  filters: { class_id: string | null; level_code: string | null };
  overall: {
    learner_count: number;
    learners_with_evidence: number;
    answered: number;
    correct: number;
    incorrect: number;
    unanswered: number;
    accuracy_pct: number | null;
    active_days: number;
  };
  by_class: Array<{ class_id: string | null; class_name: string; learners_with_evidence: number; answered: number; accuracy_pct: number | null }>;
  by_level: Array<{ level_code: string; learners_with_evidence: number; answered: number; accuracy_pct: number | null }>;
  disclosure: { raw_answers_exposed: false; excluded_rows_omitted: true; minimum_cohort_rule: string };
};

export const schoolDashboardPeriods = (institution: string) =>
  rpc<DashboardPeriod[]>("league_school_dashboard_periods", { p_institution: institution });
export const schoolDashboardFor = (institution: string, period: string, classId?: string | null, levelCode?: string | null) =>
  rpc<SchoolDashboard>("league_school_dashboard_for", { p_institution: institution, p_period: period, p_class: classId ?? null, p_level_code: levelCode ?? null });

// Phase 09D: teachers receive only classes assigned to the signed-in teacher;
// the database then reuses the verified school aggregate response for the
// selected class. The browser never supplies a teacher id.
export type TeacherClassChoice = { id: string; name: string; level_code: string | null; institution_id: string };
export const teacherClasses = (institution: string) =>
  rpc<TeacherClassChoice[]>("league_teacher_classes", { p_institution: institution });
export const teacherDashboardFor = (classId: string, period: string) =>
  rpc<SchoolDashboard>("league_teacher_dashboard_for", { p_class: classId, p_period: period });

// Phase 11: integrity review and review requests. The database decides who may read or decide; a learner is never given a review reason.
export type ReviewSubject = { index: string | null; label: string | null; period: { academic_year: string; term: number } | null };
export type ReviewTargetType = "RESULT" | "BADGE";
export type ReviewStatus = "OPEN" | "UPHELD" | "REJECTED";
export type ReviewTargets = { authorized: boolean; targets: Array<{ target_type: ReviewTargetType; target_id: string; subject: ReviewSubject }> };
export type ReviewRequest = { dispute_id: string; target_type: ReviewTargetType; subject: ReviewSubject; opened_as: "LEARNER" | "GUARDIAN"; opened_at: string; statement: string; status: ReviewStatus; message: string | null; decided_at: string | null };
export type ReviewRequests = { authorized: boolean; requests: ReviewRequest[] };
export const reviewTargets = (learner: string) => rpc<ReviewTargets>("league_review_targets", { p_learner: learner });
export const reviewStatus = (learner: string) => rpc<ReviewRequests>("league_review_status", { p_learner: learner });
export const openReview = (learner: string, type: ReviewTargetType, target: string, statement: string) =>
  rpc<{ dispute_id: string; status: ReviewStatus }>("league_review_open", { p_learner: learner, p_target_type: type, p_target: target, p_statement: statement });

export type IntegrityQueue = {
  counts: { evidence: number; results: number; holds: number; disputes: number };
  evidence: Array<{ ledger_id: string; learner_user_id: string; learner_name: string | null; source: string; occurred_at: string; outcome: string; eligibility: "PENDING" | "ELIGIBLE" | "INELIGIBLE"; reason: string; flagged_at: string }>;
  results: Array<{ result_id: string; learner_user_id: string; learner_name: string | null; index: string; period: ReviewSubject["period"]; reason: string; flagged_at: string }>;
  holds: Array<{ hold_id: string; kind: "LEARNER" | "RESULT" | "BADGE"; learner_user_id: string; learner_name: string | null; index: string | null; period: ReviewSubject["period"]; result_id: string | null; award_id: string | null; reason: string; placed_at: string }>;
  disputes: Array<{ dispute_id: string; learner_user_id: string; learner_name: string | null; opened_as: "LEARNER" | "GUARDIAN"; target_type: ReviewTargetType; subject: ReviewSubject; opened_at: string }>;
};
export type IntegrityDispute = IntegrityQueue["disputes"][number] & {
  statement: string; status: ReviewStatus; active_holds: number;
  facts: Record<string, string | number | null> | null;
  decisions: Array<{ outcome: Exclude<ReviewStatus, "OPEN">; reason: string; learner_message: string | null; decided_by: string; decided_at: string }>;
};
export type IntegrityTrailEntry = { seq: number; at: string; actor_user_id: string | null; action: string; learner_user_id: string | null; ref_type: string; ref_id: string; details: Record<string, unknown> };
export const integrityQueue = (limit = 100) => rpc<IntegrityQueue>("league_integrity_queue", { p_limit: limit });
export const integrityDispute = (dispute: string) => rpc<IntegrityDispute>("league_integrity_dispute", { p_dispute: dispute });
export const integrityTrail = (learner: string | null = null, limit = 100) => rpc<IntegrityTrailEntry[]>("league_integrity_trail", { p_learner: learner, p_limit: limit });
export const flagResult = (result: string, status: "FLAGGED" | "CLEARED" | "CONFIRMED", reason: string) =>
  rpc<{ result_id: string; status: string }>("league_integrity_flag_result", { p_result: result, p_status: status, p_reason: reason });
export const placeHold = (kind: "LEARNER" | "RESULT" | "BADGE", ref: string, reason: string) => rpc<{ hold_id: string }>("league_integrity_hold_place", { p_kind: kind, p_ref: ref, p_reason: reason });
export const releaseHold = (hold: string, reason: string) => rpc<{ hold_id: string; released: boolean }>("league_integrity_hold_release", { p_hold: hold, p_reason: reason });
export const decideDispute = (dispute: string, outcome: "UPHELD" | "REJECTED", reason: string, message: string | null = null) =>
  rpc<{ dispute_id: string; status: ReviewStatus }>("league_integrity_dispute_decide", { p_dispute: dispute, p_outcome: outcome, p_reason: reason, p_message: blank(message) });
// A flagged ledger row is decided by the ledger's own function (slice A); the integrity trail records it.
export const setEvidenceStatus = (ledger: string, integrity: "CLEAR" | "FLAGGED" | "EXCLUDED", eligibility: "PENDING" | "ELIGIBLE" | "INELIGIBLE", reason: string) =>
  rpc<{ ledger_id: string }>("league_ledger_set_status", { p_ledger: ledger, p_integrity: integrity, p_eligibility: eligibility, p_reason: reason });

// Re-marking: corrections are added beside the evidence ledger, never written over it.
export type RemarkImpact = { answers: number; to_change: number; becoming_correct: number; becoming_incorrect: number; learners: number; cannot_remark: number; unanswered: number; terms: Array<{ period_id: string; academic_year: string; term: number; answers: number }> };
export const remarkPreview = (question: string, correct: string) => rpc<RemarkImpact>("league_remark_preview", { p_question: question, p_correct: correct });
export const remarkApply = (question: string, correct: string, reason: string, expected: number) =>
  rpc<RemarkImpact & { changed: number }>("league_remark_apply", { p_question: question, p_correct: correct, p_reason: reason, p_expected: expected });

// National subject badges, issued from stored subject results.
export type SubjectBadgeOption = { version_id: string; period_id: string; level_code: string; subject_id: string; subject: string; market: string; academic_year: string; term: number; policy: string; version_no: number };
export type SubjectBadgePreview = { subject: string; definition_key: string; badge: string; material: string; cohort: number; minimum_cohort: number; maximum_rank: number; fingerprint: string; rows: Array<{ name: string; rank: number; shared: boolean; credential_id: string | null; award_status: string | null }> };
const subjectArgs = (o: SubjectBadgeOption) => ({ p_version: o.version_id, p_period: o.period_id, p_level_code: o.level_code, p_subject: o.subject_id });
export const subjectBadgeOptions = () => rpc<SubjectBadgeOption[]>("league_subject_badge_options");
export const subjectBadgePreview = (o: SubjectBadgeOption) => rpc<SubjectBadgePreview>("league_subject_badge_preview", subjectArgs(o));
export const subjectBadgeIssue = (o: SubjectBadgeOption, fingerprint: string) => rpc<{ issued: number; already: number; held: number }>("league_subject_badge_issue", { ...subjectArgs(o), p_fingerprint: fingerprint });

// Hall of Fame and special achievements.
export type FameEntry = { academic_year: string; term: number; who: string; level_code: string; badge: string; material: string; scope: string; category: string; rank: number; cohort: number };
export const hallOfFame = (limit = 60) => rpc<FameEntry[]>("league_hall_of_fame", { p_limit: limit });
export type SpecialRule = { code: string; label: string; description: string; threshold: number; threshold_label: string; status: "DRAFT" | "APPROVED" | "RETIRED"; awarded: number; waiting: number };
export type SpecialMine = { earned: Array<{ code: string; label: string; description: string; awarded_on: string; academic_year: string | null; term: number | null }>; locked: Array<{ code: string; label: string; description: string }> };
export const specialAdmin = () => rpc<SpecialRule[]>("league_special_admin");
export const specialDecide = (code: string, status: SpecialRule["status"], threshold: number, note: string) => rpc<{ code: string }>("league_special_decide", { p_code: code, p_status: status, p_threshold: threshold, p_note: note });
export const specialAward = (code: string, expected: number) => rpc<{ awarded: number }>("league_special_award", { p_code: code, p_expected: expected });
export const specialMine = (learner: string) => rpc<SpecialMine>("league_special_mine", { p_learner: learner });

// Certificates and notice choices.
export type CertificateFacts = { name: string; badge: string; material: "BRONZE" | "SILVER" | "GOLD" | "DIAMOND"; scope: string; category: string; rank: number; group_size: number; level_code: string; market: string; academic_year: string | null; term: number | null; credential_id: string; awarded_on: string; shared: boolean };
export const badgeCertificate = (award: string) => rpc<CertificateFacts>("league_badge_certificate", { p_award: award });
export const noticePreference = () => rpc<{ enabled: boolean }>("league_notice_preference");
export const setNoticePreference = (enabled: boolean) => rpc<{ enabled: boolean }>("league_notice_preference_set", { p_enabled: enabled });
