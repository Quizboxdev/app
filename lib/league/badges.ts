import tokens from "@/design-system/tokens.json";

export const BADGE_MATERIALS = ["BRONZE", "SILVER", "GOLD", "DIAMOND"] as const;
export type BadgeMaterial = (typeof BADGE_MATERIALS)[number];
export const RANK_COLOURS = ["RED", "YELLOW", "GREEN", "BLUE"] as const;
export type RankColour = (typeof RANK_COLOURS)[number];
export type BadgeState = "UNRANKED" | "CONTENDER" | "QUALIFYING" | "ELITE" | "CHAMPIONSHIP";
export type BadgeScope = "CLASS" | "SCHOOL" | "REGION" | "NATIONAL_SUBJECT" | "NATIONAL_OVERALL";

export const BADGE_SIZES = [24, 48, 96] as const;
export type BadgeSize = (typeof BADGE_SIZES)[number];

export function badgeStateForRank(rank: number | null | undefined): BadgeState {
  if (rank == null || !Number.isInteger(rank) || rank < 1) return "UNRANKED";
  if (rank > 40) return "CONTENDER";
  if (rank > 10) return "QUALIFYING";
  if (rank > 3) return "ELITE";
  return "CHAMPIONSHIP";
}

/** The four bars are cumulative: rank 40 starts red, rank 10 earns all four. */
export function rankColoursForRank(rank: number | null | undefined): RankColour[] {
  if (rank == null || !Number.isInteger(rank) || rank < 1 || rank > 40) return [];
  if (rank >= 31) return ["RED"];
  if (rank >= 21) return ["RED", "YELLOW"];
  if (rank >= 11) return ["RED", "YELLOW", "GREEN"];
  return [...RANK_COLOURS];
}

export function championshipStarsForRank(rank: number | null | undefined): number {
  return rank === 1 ? 3 : rank === 2 ? 2 : rank === 3 ? 1 : 0;
}

export function badgeMaterialForScope(scope: BadgeScope): BadgeMaterial {
  const materials: Record<BadgeScope, BadgeMaterial> = { CLASS: "BRONZE", SCHOOL: "SILVER", REGION: "GOLD", NATIONAL_SUBJECT: "GOLD", NATIONAL_OVERALL: "DIAMOND" };
  return materials[scope];
}

export type BadgeFixture = {
  id: string;
  material: BadgeMaterial;
  colourCount: 1 | 2 | 3 | 4;
  rank: number;
  rankColours: RankColour[];
  state: BadgeState;
  stars: number;
  markedPlaceholder: true;
};

const FIXTURE_RANKS = [40, 30, 20, 10] as const;
export const badgeFixtureCatalog: BadgeFixture[] = BADGE_MATERIALS.flatMap((material) => FIXTURE_RANKS.map((rank) => ({
  id: `${material.toLowerCase()}-rank-${rank}`,
  material,
  colourCount: rankColoursForRank(rank).length as 1 | 2 | 3 | 4,
  rank,
  rankColours: rankColoursForRank(rank),
  state: badgeStateForRank(rank),
  stars: championshipStarsForRank(rank),
  markedPlaceholder: true as const,
})));

export const badgeTokenSet = tokens.qBadge;
