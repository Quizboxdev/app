// Plain-words helpers for the trophy cabinet screen. They only arrange what the database already decided:
// the screen never works out a rank, a state or who may look.
import type { Trophy, TrophyState } from "@/lib/api/league";

export const TROPHY_STATES: TrophyState[] = ["ACTIVE", "ARCHIVED", "SUPERSEDED", "REVOKED"];

export const STATE_TEXT: Record<TrophyState, { title: string; help: string }> = {
  ACTIVE: { title: "Current", help: "Earned in the term that is still running (or not tied to a term)." },
  ARCHIVED: { title: "Past terms", help: "Earned in a term that has finished. These are kept for good." },
  SUPERSEDED: { title: "Replaced", help: "A later result took the place of this one." },
  REVOKED: { title: "Withdrawn", help: "QuizBox withdrew this badge after a review." },
};

const SCOPE_TEXT: Record<string, string> = {
  CLASS: "Class",
  SCHOOL: "School",
  REGION: "Region",
  NATIONAL_SUBJECT: "National subject",
  NATIONAL_OVERALL: "National overall",
};
export const scopeText = (scope: string) => SCOPE_TEXT[scope] ?? scope.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

export const periodText = <P extends { academic_year: string; term: number }>(period: P | null) => (period ? `${period.academic_year} · Term ${period.term}` : "Not tied to a term");

export const dateText = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

/** The database already orders newest first; grouping keeps that order inside each group. */
export function groupByState(trophies: Trophy[]): Record<TrophyState, Trophy[]> {
  const out: Record<TrophyState, Trophy[]> = { ACTIVE: [], ARCHIVED: [], SUPERSEDED: [], REVOKED: [] };
  for (const t of trophies) (out[t.state] ?? out.ACTIVE).push(t);
  return out;
}

export const rankText = (t: Pick<Trophy, "rank" | "eligible_cohort">) => `Rank ${t.rank} of ${t.eligible_cohort}`;
