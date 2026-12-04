// Plain words for the Academic League setup screens. A database code or constraint name is never shown to a person.

export const LEAGUE_MESSAGES: Record<string, string> = {
  QB_FEATURE_DISABLED: "The Academic League is not switched on. Turn on “Academic League: regions, periods and enrolments” in Features first.",
  LG_NOT_AUTHORISED: "Only a QuizBox administrator can do that.",
  LG_MARKET_FORBIDDEN: "You do not have access to that market.",
  LG_MARKET_NOT_FOUND: "That market was not found.",
  LG_NAME_REQUIRED: "Type a name of at least two letters or digits.",
  LG_REGION_NOT_FOUND: "That region was not found. Refresh the page and try again.",
  LG_DISTRICT_NOT_IN_REGION: "That district belongs to a different region.",
  LG_SCHOOL_NOT_FOUND: "That school was not found.",
  LG_CONFIRMATION_REQUIRED: "Tick the confirmation box first.",
  LG_LIMIT_INVALID: "The batch size must be between 1 and 5000.",
  LG_PERIOD_OVERLAP: "Those dates overlap another term in this market.",
};

// Postgres messages that reach the browser unchanged: turn the ones an administrator can cause into a sentence.
export function leagueMessage(raw: string): string {
  const code = /\b(QB_FEATURE_DISABLED|LG_[A-Z_]+)\b/.exec(raw)?.[1];
  if (code && LEAGUE_MESSAGES[code]) return LEAGUE_MESSAGES[code];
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
