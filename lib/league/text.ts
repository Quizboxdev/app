// Plain words for the Academic League setup screens. A database code or constraint name is never shown to a person.

export const LEAGUE_MESSAGES: Record<string, string> = {
  QB_FEATURE_DISABLED: "The Academic League is not switched on. Turn on “Academic League: regions, periods and enrolments” in Features first.",
  LG_NOT_AUTHORISED: "You are not allowed to do that. Only QuizBox administrators and verified school staff can.",
  LG_MARKET_FORBIDDEN: "You do not have access to that market.",
  LG_MARKET_NOT_FOUND: "That market was not found.",
  LG_NAME_REQUIRED: "Type a name of at least two letters or digits.",
  LG_REGION_NOT_FOUND: "That region was not found. Refresh the page and try again.",
  LG_DISTRICT_NOT_IN_REGION: "That district belongs to a different region.",
  LG_SCHOOL_NOT_FOUND: "That school was not found.",
  LG_CONFIRMATION_REQUIRED: "Tick the confirmation box first.",
  LG_LIMIT_INVALID: "The batch size must be between 1 and 5000.",
  LG_PERIOD_OVERLAP: "Those dates overlap another term in this market.",
  LG_LEARNER_NOT_FOUND: "That learner was not found.",
  LG_LEVEL_UNKNOWN: "That level is not recognised or is no longer in use.",
  LG_CLASS_NOT_IN_SCHOOL: "That class does not belong to this school.",
  LG_CLASS_LEVEL_MISMATCH: "That class is for a different level. Pick a class for the level, or leave the class empty.",
  LG_LEARNER_NOT_MEMBER: "This learner is not an active student of the school. Ask them to join the school first.",
  LG_MARKET_UNKNOWN: "This school has not been placed in a market yet. Ask a QuizBox administrator to link it.",
  LG_MARKET_MISMATCH: "This school belongs to a different market.",
  LG_NO_CURRENT_ENROLMENT: "This learner has no current enrolment. Refresh the list.",
  LG_DATE_BEFORE_START: "The date must be after the day the current enrolment began.",
  LG_SAME_SCHOOL: "The learner is already enrolled at this school.",
  LG_SCHOOL_REQUIRED: "Choose a school.",
  LG_NOT_A_PROMOTION: "Choose a level above the learner’s current one.",
  LG_REASON_INVALID: "Choose why the enrolment is ending.",
  LG_ENROLMENT_OVERLAP: "That date overlaps another enrolment of this learner.",
  LG_HISTORY_IMMUTABLE: "An enrolment that has ended cannot be changed.",
  LG_POLICY_VERSION_NOT_FOUND: "That scoring policy version was not found. Refresh the page and try again.",
  LG_PERIOD_NOT_FOUND: "That term was not found. Refresh the page and try again.",
  LG_PERIOD_MARKET: "That term belongs to a different market than the scoring policy.",
  LG_HELD: "A hold is in place, so this cannot go ahead. Release the hold in the review queue first.",
  LG_HOLD_EXISTS: "There is already a hold of that kind on this learner.",
  LG_HOLD_NOT_FOUND: "That hold was not found. Refresh the page and try again.",
  LG_HOLD_RELEASED: "That hold has already been released.",
  LG_REASON_REQUIRED: "Write a reason of 10 to 500 characters.",
  LG_MESSAGE_INVALID: "The message must be 3 to 500 characters, or left empty.",
  LG_DECISION_INVALID: "That decision is not possible here.",
  LG_RESULT_NOT_FOUND: "That stored result was not found.",
  LG_BADGE_NOT_FOUND: "That badge was not found.",
  LG_DISPUTE_NOT_FOUND: "That review request was not found.",
  LG_DISPUTE_TARGET_NOT_FOUND: "That result or badge can no longer be asked about. Refresh the page and choose again.",
  LG_DISPUTE_OPEN: "A review of this is already waiting for an answer.",
  LG_DISPUTE_LIMIT: "Five review requests are already waiting. Please wait for an answer first.",
  LG_STATEMENT_INVALID: "Say what you think is wrong, in 10 to 1000 characters.",
  LG_SELF_DECISION: "Another administrator must decide this one, because it concerns you or your child.",
  LG_ARGUMENT_INVALID: "The number of learners to look at must be 1 or more, or left empty for all.",
  LG_BADGE_PERIOD_OPEN: "That term has not finished, so no badge can be issued for it yet.",
  LG_BADGE_GROUP_REQUIRED: "Choose the group first.",
  LG_BADGE_COHORT_TOO_SMALL: "This group is too small for a badge.",
  LG_BADGE_RUN_CHANGED: "The ranking changed after you looked at it. Check the list again, then issue.",
  LG_BADGE_SCOPE_UNKNOWN: "That badge level is not available.",
  LG_BADGE_DEFINITION_NOT_FOUND: "There is no approved badge for that level.",
  LG_BADGE_INELIGIBLE: "That learner does not qualify for this badge.",
  LG_PUBLIC_REASON_REQUIRED: "Say why, in at least 10 characters.",
  LG_BADGE_REVOCATION_REASON_REQUIRED: "Say why this badge is revoked, in at least 10 characters.",
  LG_BADGE_SHARE_NEEDS_GUARDIAN: "A parent or guardian has to turn sharing on for this badge.",
  LG_BADGE_NOT_SHAREABLE: "This badge no longer stands, so it cannot be shared.",
  LG_QUESTION_REASON_REQUIRED: "Say what is wrong with the question, in at least 10 characters.",
  LG_QUESTION_IMPACT_CHANGED: "New answers arrived after you looked. Check again before you confirm.",
  LG_ARGUMENT_REQUIRED: "Something needed is missing. Fill in every field and try again.",
  LG_SPECIAL_NOT_APPROVED: "Approve this achievement rule before giving it to anyone.",
  LG_SPECIAL_NOT_FOUND: "That achievement was not found. Refresh the page.",
  LG_POLICY_NOT_APPROVED: "Only an approved scoring policy version can be worked out.",
  LG_POLICY_INVALID: "The scoring policy is not complete, so nothing can be worked out.",
  LG_PUBLIC_COHORT_TOO_SMALL: "Fewer than ten eligible learners have an official result, so no board can be prepared.",
  LG_PUBLIC_SNAPSHOT_NOT_FOUND: "That snapshot was not found. Refresh the page.",
  LG_PUBLIC_SNAPSHOT_STATE: "Only a draft can be approved. Refresh the page.",
  LG_PUBLIC_SNAPSHOT_NOT_APPROVED: "Approve the snapshot before publishing it.",
  LG_PUBLIC_CATEGORY_UNAVAILABLE: "That category is not available for publication.",
  LG_LEVEL_REQUIRED: "Choose an academic level.",
};

// Postgres messages that reach the browser unchanged: turn the ones an administrator can cause into a sentence.
export function leagueMessage(raw: string): string {
  const code = /\b(QB_FEATURE_DISABLED|LG_[A-Z_]+)\b/.exec(raw)?.[1];
  if (code && LEAGUE_MESSAGES[code]) return LEAGUE_MESSAGES[code];
  if (/learner_enrolments_one_current/i.test(raw)) return "This learner already has a current enrolment. Promote, transfer or end it instead.";
  if (/duplicate key/i.test(raw)) return "That already exists in this market.";
  if (/academic_year/i.test(raw) && /check/i.test(raw)) return "Write the academic year like 2026/2027.";
  if (/ends_on|starts_on/i.test(raw) && /check/i.test(raw)) return "The end date must be after the start date.";
  if (/check constraint/i.test(raw) && /term/i.test(raw)) return "The term must be 1, 2, 3 or 4.";
  if (/permission denied|not authori[sz]ed|42501/i.test(raw)) return "You are not allowed to do that.";
  return "That did not work. Please try again.";
}

// What each reason for leaving a learner out means, and what to do about it.
export const SKIP_REASONS: Record<string, { label: string; help: string }> = {
  LEVEL_UNKNOWN: { label: "Level not recognised", help: "The student’s grade is empty or is not an active level. Fix the grade, or leave the learner out of the League." },
  MARKET_UNKNOWN: { label: "Market not known", help: "No market on the school or the profile, and not exactly one market membership. Map the school to a market, or set the profile’s market." },
  MARKET_CONFLICT: { label: "School and profile disagree on the market", help: "The school is mapped to one market and the student’s profile says another. Decide which is right; nobody is guessed." },
};

// Notes about how a learner would be placed. They do not stop the enrolment; they tell you how much was inferred.
export const FLAG_LABELS: Record<string, string> = {
  NO_SCHOOL: "No school could be found",
  SCHOOL_FROM_CLASS: "School taken from the class",
  CLASS_OTHER_SCHOOL: "Class belongs to a different school, so no class was recorded",
  CLASS_LEVEL_MISMATCH: "Class is for a different level, so no class was recorded",
  MULTIPLE_CLASSES: "In more than one active class; the newest was used",
};

export const BASIS_LABELS: Record<string, string> = {
  LEVEL_HISTORY: "Date of promotion into the current level",
  CLASS_JOIN: "Date the class was joined",
  PROFILE_CREATED: "Date the profile was created",
};

export const DISAGREEMENT_LABELS: Record<string, { label: string; help: string }> = {
  school_differs: { label: "School differs", help: "The enrolment names another school than the student’s profile." },
  level_differs: { label: "Level differs", help: "The enrolment has another level than the student’s profile." },
  profile_inactive: { label: "Profile no longer active", help: "A current enrolment exists for a student whose profile is inactive, archived or erased." },
};

export type BackfillPreview = {
  already_enrolled: number; not_yet_enrolled: number; would_create: number; skipped: Record<string, number>;
  by_start_basis: Record<string, number>; by_flag: Record<string, number>; with_school: number; with_class: number;
};

// One sentence the administrator reads before ticking the confirmation. It says what will and will not happen.
export function backfillSummary(p: BackfillPreview): string {
  const skipped = Object.values(p.skipped).reduce((a, b) => a + b, 0);
  if (p.would_create === 0) return skipped ? `Nothing to create. ${skipped} learner${skipped === 1 ? "" : "s"} cannot be placed without guessing.` : "Nothing to create. Every active student already has an enrolment.";
  const noSchool = p.would_create - p.with_school;
  return `${p.would_create} learner${p.would_create === 1 ? "" : "s"} will get an enrolment marked “reconstructed”${noSchool ? `, ${noSchool} of them with no school` : ""}.${skipped ? ` ${skipped} will be left out and listed below.` : ""}`;
}

export const isoDay = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : d);
export const periodLabel = (p: { academic_year: string; term: number }) => `${p.academic_year}, term ${p.term}`;

// ---- School-staff roster (slice D)
export const ROSTER_STATUS: Record<string, { label: string; help: string }> = {
  ENROLLED: { label: "Enrolled", help: "Has a current enrolment at this school." },
  NOT_ENROLLED: { label: "Not enrolled", help: "An active student of the school with no enrolment yet." },
  ELSEWHERE: { label: "Enrolled elsewhere", help: "An active student of this school whose current enrolment is at another school. Transfer them here to move it." },
};
export const VERIFICATION_LABELS: Record<string, string> = {
  VERIFIED: "Verified by the school",
  SELF_DECLARED: "Declared by the learner",
  RECONSTRUCTED: "Rebuilt from older records",
};
export const END_REASONS: Array<{ code: "WITHDRAWN" | "CORRECTION"; label: string; help: string }> = [
  { code: "WITHDRAWN", label: "Left the school", help: "The learner is no longer at this school. Their history stays." },
  { code: "CORRECTION", label: "Entered by mistake", help: "The enrolment was wrong. It is closed, not edited; enrol again with the right details." },
];

export function rosterSummary(c: { total: number; enrolled: number; not_enrolled: number; elsewhere: number }): string {
  if (c.total === 0) return "No learners yet. Students appear here once they join the school.";
  const bits = [`${c.enrolled} enrolled`, `${c.not_enrolled} not enrolled`];
  if (c.elsewhere) bits.push(`${c.elsewhere} enrolled at another school`);
  return `${c.total} learner${c.total === 1 ? "" : "s"}: ${bits.join(", ")}.`;
}

export const levelLabel = (levels: Array<{ code: string; label: string }>, code: string | null | undefined) => (code ? levels.find((l) => l.code === code)?.label ?? code : "—");

// Several learners are changed one at a time. This is the sentence that says what happened to each, so a partial success is never hidden.
export function batchSummary(verb: string, done: number, failed: Array<{ name: string; message: string }>): string {
  const ok = `${verb} ${done} learner${done === 1 ? "" : "s"}.`;
  if (!failed.length) return ok;
  return `${ok} ${failed.length} could not be changed: ${failed.slice(0, 3).map((f) => `${f.name} (${f.message})`).join("; ")}${failed.length > 3 ? `; and ${failed.length - 3} more` : ""}`;
}
