// Plain-words helpers for the academic passport screen. They only arrange what the database already decided:
// the screen never works out a level, a best badge or who may look.
import type { PassportLevel } from "@/lib/api/league";

export const VERIFICATION_TEXT: Record<PassportLevel["verification"], string> = {
  VERIFIED: "Confirmed by the school",
  SELF_DECLARED: "Entered by the learner or a parent",
  RECONSTRUCTED: "Rebuilt from earlier records",
};

export const END_REASON_TEXT: Record<NonNullable<PassportLevel["end_reason"]>, string> = {
  TRANSFER: "Moved to another school",
  PROMOTION: "Moved up a level",
  WITHDRAWN: "Left the school",
  CORRECTION: "Corrected",
};

export const verificationText = (v: PassportLevel["verification"]) => VERIFICATION_TEXT[v] ?? "Not stated";
export const endReasonText = (r: PassportLevel["end_reason"]) => (r ? END_REASON_TEXT[r] ?? "Ended" : "");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Fixed month names so the text is the same on every device (some locales write "Sept").
const monthDay = (iso: string) => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/** "Sep 2026 to now" for a current level, "Sep 2025 to Jul 2026" for one that ended. */
export const spanText = (l: Pick<PassportLevel, "valid_from" | "valid_to" | "current">) => {
  const from = monthDay(l.valid_from);
  const to = l.current || !l.valid_to ? "now" : monthDay(l.valid_to);
  return from ? `${from} to ${to}` : "Dates not recorded";
};

/** A percentage the database sent, or a dash when it sent none. */
export const pctText = (n: number | null | undefined) => (typeof n === "number" ? `${Math.round(n * 10) / 10}%` : "–");
export const SUBJECT_STATUS_TEXT: Record<"OFFICIAL" | "PROVISIONAL", string> = { OFFICIAL: "Official", PROVISIONAL: "Not enough evidence yet" };

export const STREAM_TEXT: Record<"PRACTICE" | "ASSIGNMENT" | "COMPETITION" | "MOCK", string> = { PRACTICE: "Practice", ASSIGNMENT: "Assignments", COMPETITION: "Competitions", MOCK: "Mock exams" };
export const streamText = (s: string) => STREAM_TEXT[s as keyof typeof STREAM_TEXT] ?? s;

/** "+8 points", "-3 points", "no change": the change between two finished terms, as the database stored it. */
export const changeText = (n: number) => {
  const v = Math.round(n * 10) / 10;
  if (v === 0) return "No change";
  return `${v > 0 ? "+" : "−"}${Math.abs(v)} ${Math.abs(v) === 1 ? "point" : "points"}`;
};
