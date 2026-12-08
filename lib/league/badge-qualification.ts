import {
  badgeMaterialForScope,
  badgeStateForRank,
  championshipStarsForRank,
  rankColoursForRank,
  type BadgeMaterial,
  type BadgeScope,
  type BadgeState,
  type RankColour,
} from "./badges";

export const BADGE_MINIMUM_COHORT = 10;
export const BADGE_AWARD_MAX_RANK = 40;
export type RankingStatus = "LIVE" | "PROVISIONAL" | "FINALIZED" | "REVOKED" | "SUPERSEDED";

export type BadgeQualificationInput = {
  scope: string;
  rank: number | null | undefined;
  eligibleCohort: number;
  rankingStatus: RankingStatus | string;
};

export type BadgeQualification = {
  eligible: boolean;
  reason: "ELIGIBLE" | "INVALID_SCOPE" | "RANK_MISSING" | "RANK_OUTSIDE_AWARD_BAND" | "COHORT_TOO_SMALL" | "RANKING_NOT_FINALIZED";
  scope: BadgeScope | null;
  material: BadgeMaterial | null;
  state: BadgeState;
  rank: number | null;
  eligibleCohort: number;
  minimumCohort: number;
  rankColours: RankColour[];
  stars: number;
};

export function isBadgeScope(value: string): value is BadgeScope {
  return ["CLASS", "SCHOOL", "REGION", "NATIONAL_SUBJECT", "NATIONAL_OVERALL"].includes(value);
}

export function qualifyBadge(input: BadgeQualificationInput): BadgeQualification {
  const scope = input.scope.trim().toUpperCase();
  const rank = Number.isInteger(input.rank) && Number(input.rank) > 0 ? Number(input.rank) : null;
  const base = { scope: isBadgeScope(scope) ? scope : null, rank, eligibleCohort: input.eligibleCohort, minimumCohort: BADGE_MINIMUM_COHORT, state: badgeStateForRank(rank), rankColours: rankColoursForRank(rank), stars: championshipStarsForRank(rank) };
  if (!isBadgeScope(scope)) return { ...base, eligible: false, reason: "INVALID_SCOPE", material: null };
  const material = badgeMaterialForScope(scope);
  if (rank === null) return { ...base, eligible: false, reason: "RANK_MISSING", material };
  if (rank > BADGE_AWARD_MAX_RANK) return { ...base, eligible: false, reason: "RANK_OUTSIDE_AWARD_BAND", material };
  if (!Number.isInteger(input.eligibleCohort) || input.eligibleCohort < BADGE_MINIMUM_COHORT) return { ...base, eligible: false, reason: "COHORT_TOO_SMALL", material };
  if (input.rankingStatus !== "FINALIZED") return { ...base, eligible: false, reason: "RANKING_NOT_FINALIZED", material };
  return { ...base, eligible: true, reason: "ELIGIBLE", material };
}

/** Stable input key for database idempotency; the database stores the source fingerprint too. */
export function badgeIdempotencyKey(recipientId: string, definitionKey: string, rankingSnapshotRef: string): string {
  return [recipientId.trim(), definitionKey.trim().toUpperCase(), rankingSnapshotRef.trim()].join("|");
}
