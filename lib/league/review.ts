// Plain words for the review-request and integrity screens. They only arrange what the database already decided.
import type { ReviewStatus, ReviewSubject, ReviewTargetType } from "@/lib/api/league";
import { periodText } from "@/lib/league/trophies";

const INDEX_TEXT: Record<string, string> = { QMI: "Overall mastery", QPI: "Practice figure", QCI: "Competition figure", QCOI: "Curriculum coverage", QGI: "Growth between terms" };

/** "Overall mastery · 2025/2026 · Term 1" or "Bronze Q-Badge · …": a name only, never a figure. */
export const subjectText = (type: ReviewTargetType, subject: ReviewSubject | null) => {
  const name = type === "BADGE" ? subject?.label ?? "Badge" : INDEX_TEXT[subject?.index ?? ""] ?? "Result";
  return `${name} · ${periodText(subject?.period ?? null)}`;
};

export const STATUS_TEXT: Record<ReviewStatus, { label: string; help: string; tone: "info" | "success" | "neutral" }> = {
  OPEN: { label: "Waiting", help: "QuizBox has not answered yet.", tone: "info" },
  UPHELD: { label: "Agreed", help: "QuizBox agreed that something needed attention.", tone: "success" },
  REJECTED: { label: "Not changed", help: "QuizBox looked and did not change it.", tone: "neutral" },
};

export const ACTION_TEXT: Record<string, string> = {
  EVIDENCE_STATUS: "Answer reviewed", RESULT_FLAGGED: "Result flagged", RESULT_CLEARED: "Result flag cleared", RESULT_CONFIRMED: "Result concern confirmed",
  HOLD_PLACED: "Hold placed", HOLD_RELEASED: "Hold released", DISPUTE_OPENED: "Review asked for", DISPUTE_UPHELD: "Request upheld", DISPUTE_REJECTED: "Request rejected",
  BADGE_ISSUED: "Badge issued", BADGE_REVOKED: "Badge revoked", BADGE_SUPERSEDED: "Badge replaced",
  PUBLICATION_APPROVED: "Leaderboard approved", PUBLICATION_PUBLISHED: "Leaderboard published", PUBLICATION_RETIRED: "Leaderboard retired",
};
export const actionText = (action: string) => ACTION_TEXT[action] ?? action.replace(/_/g, " ").toLowerCase();

export const MIN_STATEMENT = 10, MAX_STATEMENT = 1000;
export const MIN_REASON = 10, MAX_REASON = 500;
