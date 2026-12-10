// Plain-words text for the milestones the database returns. It chooses words only:
// which badge is locked, what the next band is and who may look are all decided by the database.
import type { LeagueBadgeProgress, LeagueMilestone } from "@/lib/api/league";
import { periodText, scopeText } from "./trophies";

export const BADGE_STATE_TEXT: Record<LeagueBadgeProgress["state"], string> = { EARNED: "Earned", ACHIEVABLE: "Achievable", LOCKED: "Locked" };

const LOCK_TEXT: Record<string, string> = {
  NOT_OFFERED_YET: "QuizBox does not rank single subjects yet, so this badge cannot be earned for now.",
  NEEDS_VERIFIED_ENROLMENT: "Needs a school that has verified this learner.",
  NEEDS_CLASS: "Needs a class at the verified school.",
  NEEDS_REGION: "Needs the school to be placed in a region.",
};

export function badgeProgressText(b: LeagueBadgeProgress): string {
  if (b.state === "EARNED") return `Best confirmed rank at this level: ${b.best_rank}.`;
  if (b.state === "LOCKED") return LOCK_TEXT[b.reason ?? ""] ?? "Not open yet.";
  return `For ranks 1 to ${b.maximum_rank} in a confirmed ranking of at least ${b.minimum_cohort} learners.`;
}

export function milestoneText(m: LeagueMilestone): { title: string; help: string } {
  const where = m.scope ? `${scopeText(m.scope)} ranking.` : "";
  const sofar = m.best_rank ? ` Best confirmed rank so far: ${m.best_rank}.` : "";
  const target = m.target_rank;
  switch (m.code) {
    case "FIRST_OFFICIAL_RANKING": return { title: "Get a first official ranking", help: "It appears after a term ends and the official result is confirmed for a school that has verified the learner." };
    case "FIRST_BADGE": return { title: "Earn a first confirmed badge", help: "Badges are issued after a term’s rankings are confirmed." };
    case "ENTER_TOP_40": return { title: `Enter the Top ${target}`, help: `${where} A badge needs at least ${m.minimum_cohort} learners in the ranking.` };
    case "UNLOCK_YELLOW": return { title: `Unlock yellow: reach the Top ${target}`, help: `${where}${sofar}` };
    case "UNLOCK_GREEN": return { title: `Unlock green: reach the Top ${target}`, help: `${where}${sofar}` };
    case "UNLOCK_BLUE": return { title: `Unlock blue: reach the Top ${target}`, help: `${where}${sofar}` };
    case "REACH_TOP_3": return { title: `Reach the Top ${target}`, help: `${where}${sofar}` };
    case "REACH_FIRST": return { title: "Reach first place", help: `${where}${sofar}` };
    case "IMPROVE_TOPIC": return { title: `Strengthen ${m.topic}`, help: "Understanding this topic better is a useful next step." };
    case "PERSONAL_BEST": return { title: `Beat the personal best of ${m.value}%`, help: `Highest official overall mastery at this level, from ${periodText(m.period ?? null)}.` };
    default: return { title: "A new milestone", help: "" };
  }
}
