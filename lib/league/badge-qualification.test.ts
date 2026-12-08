import { describe, expect, it } from "vitest";
import { badgeIdempotencyKey, qualifyBadge } from "./badge-qualification";

describe("badge qualification", () => {
  it("requires finalized ranking, an award-band rank and a meaningful cohort", () => {
    expect(qualifyBadge({ scope: "CLASS", rank: 10, eligibleCohort: 10, rankingStatus: "FINALIZED" })).toMatchObject({ eligible: true, material: "BRONZE", state: "ELITE" });
    expect(qualifyBadge({ scope: "SCHOOL", rank: 10, eligibleCohort: 10, rankingStatus: "PROVISIONAL" }).reason).toBe("RANKING_NOT_FINALIZED");
    expect(qualifyBadge({ scope: "SCHOOL", rank: 10, eligibleCohort: 9, rankingStatus: "FINALIZED" }).reason).toBe("COHORT_TOO_SMALL");
    expect(qualifyBadge({ scope: "NATIONAL_OVERALL", rank: 41, eligibleCohort: 100, rankingStatus: "FINALIZED" }).reason).toBe("RANK_OUTSIDE_AWARD_BAND");
  });

  it("rejects invalid scope and missing rank without awarding", () => {
    expect(qualifyBadge({ scope: "COUNTRY", rank: 1, eligibleCohort: 20, rankingStatus: "FINALIZED" })).toMatchObject({ eligible: false, reason: "INVALID_SCOPE", material: null });
    expect(qualifyBadge({ scope: "CLASS", rank: null, eligibleCohort: 20, rankingStatus: "FINALIZED" }).reason).toBe("RANK_MISSING");
  });

  it("keeps registry identity stable for reprocessing", () => {
    expect(badgeIdempotencyKey(" learner-1 ", "class_bronze", "snapshot-9")).toBe("learner-1|CLASS_BRONZE|snapshot-9");
  });
});
