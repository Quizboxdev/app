import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import TrophyCabinetScreen, { MilestoneSections, TrophyShelves, loadMilestones } from "./TrophyCabinet";
import StudentTrophiesPage from "@/app/(app)/student/trophies/page";
import ParentTrophiesPage from "@/app/(app)/parent/trophies/page";
import { groupByState, periodText, rankText, scopeText } from "@/lib/league/trophies";
import type { LeagueBadgeProgress, LeagueMilestone, LeagueMilestones, Trophy, TrophyCabinet } from "@/lib/api/league";
import { badgeProgressText, milestoneText } from "@/lib/league/milestones";
import { DEFAULT_FLAGS } from "@/lib/core/config";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const trophy = (over: Partial<Trophy>): Trophy => ({
  id: "t1", credential_id: "QB-1", definition_key: "school-math", label: "School Maths champion", scope: "SCHOOL", material: "SILVER", rank_band: "CHAMPIONSHIP",
  rank: 2, rank_colours: ["RED", "YELLOW", "GREEN", "BLUE"], championship_stars: 2, achievement_category: "RANKING", level_code: "B7", subject_code: "MATH",
  eligible_cohort: 120, awarded_at: "2026-12-10T08:00:00Z", state: "ACTIVE", period: { id: "p1", academic_year: "2026/2027", term: 1 }, ...over,
});
const cabinet = (trophies: Trophy[], counts?: TrophyCabinet["counts"]): TrophyCabinet => ({ authorized: true, trophies, counts: counts ?? { total: trophies.length, active: 0, archived: 0, revoked: 0, superseded: 0 } });

describe("trophy cabinet shelves", () => {
  it("groups badges by the state the database gave and never recomputes it", () => {
    const g = groupByState([trophy({ id: "a" }), trophy({ id: "b", state: "ARCHIVED" }), trophy({ id: "c", state: "REVOKED" }), trophy({ id: "d", state: "SUPERSEDED" })]);
    expect(g.ACTIVE.map((t) => t.id)).toEqual(["a"]); expect(g.ARCHIVED).toHaveLength(1); expect(g.REVOKED).toHaveLength(1); expect(g.SUPERSEDED).toHaveLength(1);
  });
  it("writes rank, scope and term in plain words", () => {
    expect(rankText({ rank: 2, eligible_cohort: 120 })).toBe("Rank 2 of 120");
    expect(scopeText("NATIONAL_OVERALL")).toBe("National overall");
    expect(scopeText("SOMETHING_NEW")).toBe("Something new");
    expect(periodText({ id: "p", academic_year: "2026/2027", term: 3 })).toBe("2026/2027 · Term 3");
    expect(periodText(null)).toBe("Not tied to a term");
  });
  it("shows each non-empty shelf with its heading, the badge and the totals", () => {
    const h = html(<TrophyShelves who="You" cabinet={cabinet([trophy({}), trophy({ id: "b", state: "ARCHIVED", label: "Class Science badge", scope: "CLASS", material: "BRONZE", rank: 15 })], { total: 2, active: 1, archived: 1, revoked: 0, superseded: 0 })} />);
    expect(h).toContain("Current (1)"); expect(h).toContain("Past terms (1)"); expect(h).not.toContain("Withdrawn (");
    expect(h).toContain("School Maths champion"); expect(h).toContain("Rank 2 of 120"); expect(h).toContain("2026/2027 · Term 1"); expect(h).toContain("10 Dec 2026");
    expect(h).toContain('data-trophy-state="ARCHIVED"'); expect(h).toContain("Badge totals");
  });
  it("keeps replaced and withdrawn badges visible and labelled, without a reason", () => {
    const h = html(<TrophyShelves who="You" cabinet={cabinet([trophy({ id: "r", state: "REVOKED" }), trophy({ id: "s", state: "SUPERSEDED" })], { total: 2, active: 0, archived: 0, revoked: 1, superseded: 1 })} />);
    expect(h).toContain("Withdrawn (1)"); expect(h).toContain("Replaced (1)"); expect(h).not.toMatch(/reason/i);
  });
  it("says so when a window is shown of a longer history", () => {
    const h = html(<TrophyShelves who="You" cabinet={cabinet([trophy({})], { total: 250, active: 1, archived: 249, revoked: 0, superseded: 0 })} />);
    expect(h).toContain("Showing the 1 most recent of 250 badges.");
  });
  it("shows a friendly empty state and a not-allowed state, and no badges for either", () => {
    expect(html(<TrophyShelves who="Ama" cabinet={cabinet([])} />)).toContain("No badges yet");
    const denied = html(<TrophyShelves who="Ama" cabinet={{ authorized: false, trophies: [], counts: null }} />);
    expect(denied).toContain("not available to you"); expect(denied).not.toContain("Badge totals");
  });
});

describe("the two pages", () => {
  it("render a header and the loading state before anything is known, with no badge data", () => {
    const s = html(<StudentTrophiesPage />); const p = html(<ParentTrophiesPage />);
    expect(s).toContain("My trophy cabinet"); expect(s).toContain("Loading the trophy cabinet"); expect(s).not.toContain("data-trophy-state");
    expect(p).toContain("Trophy cabinet"); expect(p).toContain("Loading the trophy cabinet");
  });
  it("renders the screen in both modes on first paint without throwing", () => {
    expect(html(<TrophyCabinetScreen mode="learner" />)).toContain("Loading");
    expect(html(<TrophyCabinetScreen mode="parent" />)).toContain("Loading");
  });
});

const progressBadge = (over: Partial<LeagueBadgeProgress>): LeagueBadgeProgress => ({ definition_key: "CLASS_BRONZE", label: "Bronze Q-Badge", scope: "CLASS", material: "BRONZE", state: "ACHIEVABLE", reason: null, best_rank: null, minimum_cohort: 10, maximum_rank: 40, ...over });
const progress = (milestones: LeagueMilestone[], badges: LeagueBadgeProgress[] = [progressBadge({})]): LeagueMilestones => ({ authorized: true, counts: { earned: 0, achievable: 1, locked: 0 }, badges, milestones, next: milestones[0] ?? null });

describe("milestones switched off", () => {
  it("is off by default, asks the database nothing and adds nothing to the screen", async () => {
    expect(DEFAULT_FLAGS.league_milestones_v1).toBe(false);
    const read = vi.fn();
    expect(await loadMilestones(DEFAULT_FLAGS, "learner", read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(html(<MilestoneSections progress={null} />)).toBe("");
    const h = html(<StudentTrophiesPage />);
    expect(h).not.toContain("Next milestones"); expect(h).not.toContain("Locked and achievable");
  });
  it("asks when it is on, and a failure leaves the cabinet alone", async () => {
    const reply = progress([]);
    expect(await loadMilestones({ league_milestones_v1: true }, "learner", async () => reply)).toBe(reply);
    expect(await loadMilestones({ league_milestones_v1: true }, "learner", async () => { throw new Error("QB_FEATURE_DISABLED"); })).toBeNull();
  });
});

describe("next milestones and locked or achievable badges", () => {
  it("marks the first milestone as next, shows at most five, and keeps the database order", () => {
    const list: LeagueMilestone[] = [
      { code: "FIRST_BADGE" }, { code: "UNLOCK_YELLOW", definition_key: "CLASS_BRONZE", scope: "CLASS", target_rank: 30, best_rank: 35 },
      { code: "ENTER_TOP_40", definition_key: "SCHOOL_SILVER", scope: "SCHOOL", target_rank: 40, minimum_cohort: 10 }, { code: "IMPROVE_TOPIC", topic: "Fractions" },
      { code: "PERSONAL_BEST", value: 72.25, period: { academic_year: "2025/2026", term: 3 } }, { code: "REACH_FIRST", definition_key: "REGION_GOLD", scope: "REGION", target_rank: 1, best_rank: 2 },
    ];
    const h = html(<MilestoneSections progress={progress(list)} />);
    expect(h.match(/data-milestone=/g)).toHaveLength(5);
    expect(h).not.toContain("Reach first place");
    expect(h.indexOf("Earn a first confirmed badge")).toBeLessThan(h.indexOf("Unlock yellow: reach the Top 30"));
    expect(h).toContain("Best confirmed rank so far: 35."); expect(h).toContain("Enter the Top 40"); expect(h).toContain("Strengthen Fractions");
    expect(h).toContain("Beat the personal best of 72.25%"); expect(h).toContain("2025/2026 · Term 3");
    expect(h).toContain("not a live position");
  });
  it("shows each badge with its state and a plain reason when locked", () => {
    const h = html(<MilestoneSections progress={progress([], [
      progressBadge({ state: "EARNED", best_rank: 12 }), progressBadge({ definition_key: "REGION_GOLD", scope: "REGION", state: "LOCKED", reason: "NEEDS_REGION" }),
      progressBadge({ definition_key: "SCHOOL_SILVER", scope: "SCHOOL" }),
    ])} />);
    expect(h).toContain('data-badge-progress="EARNED"'); expect(h).toContain('data-badge-progress="LOCKED"'); expect(h).toContain('data-badge-progress="ACHIEVABLE"');
    expect(h).toContain("Best confirmed rank at this level: 12."); expect(h).toContain("placed in a region"); expect(h).toContain("at least 10 learners");
    expect(h).toContain("There is no new milestone right now.");
    expect(badgeProgressText(progressBadge({ state: "LOCKED", reason: "SOMETHING_NEW" }))).toBe("Not open yet.");
    expect(milestoneText({ code: "SOMETHING_NEW" as never }).title).toBe("A new milestone");
  });
  it("shows nothing to someone the database did not allow", () => {
    expect(html(<MilestoneSections progress={{ authorized: false, counts: null, badges: [], milestones: [], next: null }} />)).toBe("");
  });
});
