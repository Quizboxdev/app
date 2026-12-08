import { describe, expect, it } from "vitest";
import { badgeFixtureCatalog, badgeMaterialForScope, badgeStateForRank, championshipStarsForRank, rankColoursForRank } from "./badges";

describe("Q-Badge design contract", () => {
  it("keeps rank colour boundaries deterministic", () => {
    expect(rankColoursForRank(null)).toEqual([]);
    expect(rankColoursForRank(41)).toEqual([]);
    expect(rankColoursForRank(40)).toEqual(["RED"]);
    expect(rankColoursForRank(31)).toEqual(["RED"]);
    expect(rankColoursForRank(30)).toEqual(["RED", "YELLOW"]);
    expect(rankColoursForRank(21)).toEqual(["RED", "YELLOW"]);
    expect(rankColoursForRank(20)).toEqual(["RED", "YELLOW", "GREEN"]);
    expect(rankColoursForRank(11)).toEqual(["RED", "YELLOW", "GREEN"]);
    expect(rankColoursForRank(10)).toEqual(["RED", "YELLOW", "GREEN", "BLUE"]);
    expect(rankColoursForRank(3)).toHaveLength(4);
  });

  it("uses explicit neutral, qualifying, elite and championship states", () => {
    expect(badgeStateForRank(null)).toBe("UNRANKED");
    expect(badgeStateForRank(41)).toBe("CONTENDER");
    expect(badgeStateForRank(40)).toBe("QUALIFYING");
    expect(badgeStateForRank(10)).toBe("ELITE");
    expect(badgeStateForRank(3)).toBe("CHAMPIONSHIP");
    expect(championshipStarsForRank(3)).toBe(1);
    expect(championshipStarsForRank(2)).toBe(2);
    expect(championshipStarsForRank(1)).toBe(3);
  });

  it("maps scope to material and provides 16 marked review combinations", () => {
    expect(badgeMaterialForScope("CLASS")).toBe("BRONZE");
    expect(badgeMaterialForScope("SCHOOL")).toBe("SILVER");
    expect(badgeMaterialForScope("NATIONAL_SUBJECT")).toBe("GOLD");
    expect(badgeMaterialForScope("NATIONAL_OVERALL")).toBe("DIAMOND");
    expect(badgeFixtureCatalog).toHaveLength(16);
    expect(new Set(badgeFixtureCatalog.map((fixture) => fixture.material)).size).toBe(4);
    expect(badgeFixtureCatalog.every((fixture) => fixture.markedPlaceholder)).toBe(true);
  });
});
