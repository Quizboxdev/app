import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrophyCollection } from "./LeagueTrophyCabinet";
import type { TrophyCabinet } from "@/lib/api/league";

const cabinet: TrophyCabinet = {
  authorized: true,
  learner_user_id: "learner-1",
  counts: { total: 2, active: 1, archived: 1, revoked: 0, superseded: 0 },
  trophies: [
    { id: "a1", credential_id: "QB-1", definition_key: "OVERALL", label: "Certificate of Excellence", scope: "National", material: "GOLD", rank_band: "ELITE", rank: 2, rank_colours: ["RED"], championship_stars: 0, achievement_category: "Overall", level_code: "B7", subject_code: null, eligible_cohort: 25, awarded_at: "2026-11-15T12:00:00Z", state: "ACTIVE", period: { id: "p1", academic_year: "2026/2027", term: 1 } },
    { id: "a2", credential_id: "QB-2", definition_key: "SUBJECT", label: "Subject Honour", scope: "School", material: "SILVER", rank_band: "TOP_10", rank: 4, rank_colours: ["BLUE"], championship_stars: 0, achievement_category: "Subject", level_code: "B7", subject_code: "MATHEMATICS", eligible_cohort: 12, awarded_at: "2026-04-10T12:00:00Z", state: "ARCHIVED", period: { id: "p0", academic_year: "2025/2026", term: 2 } },
  ],
};

describe("learner trophy cabinet", () => {
  it("separates current titles from permanent achievement history", () => {
    const html = renderToStaticMarkup(<TrophyCollection cabinet={cabinet} />);
    expect(html).toContain("Current titles");
    expect(html).toContain("Achievement history");
    expect(html).toContain("Active title");
    expect(html).toContain("Archived");
    expect(html).toContain("Private achievement record");
  });

  it("explains an empty cabinet without exposing internal status codes", () => {
    const html = renderToStaticMarkup(<TrophyCollection cabinet={{ ...cabinet, trophies: [], counts: { total: 0, active: 0, archived: 0, revoked: 0, superseded: 0 } }} />);
    expect(html).toContain("Your trophy cabinet is ready");
    expect(html).not.toMatch(/QB_|LG_/);
  });
});
