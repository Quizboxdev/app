import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import PublicLeaderboardScreen from "./PublicLeaderboard";
import { BoardClosed, BoardFilters, BoardTable } from "./PublicBoardView";
import { metadata } from "@/app/(public)/league/page";
import type { PublicLeaderboard, PublicMyRank } from "@/lib/api/league";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { loadBoard, marketClaim, selectionFrom, selectionQuery } from "@/lib/league/public-board";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const markets = [{ id: "m-gh", name: "Ghana" }, { id: "m-ng", name: "Nigeria" }];
const selection = { market: "m-gh", level: "B9", category: "MASTERY" };
const row = (over: Partial<PublicLeaderboard["rows"][number]> = {}) => ({ rank: 1, display_name: "Ama M.", value: 91.5, shared: false, rank_movement: 2, badge_code: null, ...over });
const board = (over: Partial<PublicLeaderboard> = {}): PublicLeaderboard => ({
  published: true, market_id: "m-gh", period_id: "p1", category: "MASTERY", level_code: "B9", methodology_version: "league-ranking-v1",
  eligible_count: 52, published_at: "2026-12-01T10:00:00Z", rows: [row(), row({ rank: 12, display_name: "Kofi B.", shared: true, rank_movement: -1 })], ...over,
});
const readers = (over: Partial<Parameters<typeof loadBoard>[0]> = {}) => ({ publicLeaderboard: async () => board(), publicMyRank: async (): Promise<PublicMyRank> => ({ visible: false }), ...over });
const disabled = () => Promise.reject(Object.assign(new Error("off"), { code: "QB_FEATURE_DISABLED" }));

describe("the switch is off", () => {
  it("is off by default", () => expect(DEFAULT_FLAGS.league_public_leaderboard_v1).toBe(false));

  it("gives a closed result that carries no data, even for a signed-in learner whose own-rank call answered", async () => {
    const result = await loadBoard(readers({ publicLeaderboard: disabled, publicMyRank: async () => ({ visible: true, rank: 3, display_name: "Ama M." }) }), selection);
    expect(result).toEqual({ state: "closed" });
  });

  it("renders a plain not-available state with no filters, table or names", () => {
    const h = html(<BoardClosed />);
    expect(h).toContain("not available yet");
    expect(h).not.toMatch(/<select|<table|<button|Ghana/);
  });

  it("draws only the loading line before the database has answered", () => {
    const h = html(<PublicLeaderboardScreen />);
    expect(h).toContain("Loading");
    expect(h).not.toMatch(/<select|<table|<button/);
  });
});

describe("reading the board", () => {
  it("keeps the board when only the own-rank call fails", async () => {
    const result = await loadBoard(readers({ publicMyRank: () => Promise.reject(new Error("x")) }), selection);
    expect(result).toMatchObject({ state: "ready", myRank: undefined });
  });

  it("does not repeat a database message to the visitor", async () => {
    const result = await loadBoard(readers({ publicLeaderboard: () => Promise.reject(new Error("relation quizbox_league.x does not exist")) }), selection);
    expect(result).toEqual({ state: "error", message: "The leaderboard could not be loaded. Please try again." });
  });

  it("takes filters from the address only when they are on the lists", () => {
    expect(selectionFrom("?market=m-ng&level=SHS1&category=PRACTICE", markets)).toEqual({ market: "m-ng", level: "SHS1", category: "PRACTICE" });
    expect(selectionFrom("?market=other&level=K1&category=GROWTH", markets)).toEqual({ market: "m-gh", level: "B7", category: "MASTERY" });
    expect(selectionFrom(`?${selectionQuery(selection)}`, markets)).toEqual(selection);
  });
});

describe("the published board", () => {
  it("offers the market, level and four category filters the readers support, and no school or region filter", () => {
    const h = html(<BoardFilters markets={markets} selection={selection} onChange={() => undefined} />);
    expect(h).toContain("Nigeria"); expect(h).toContain("SHS3");
    for (const label of ["Mastery Champions", "Practice Champions", "Competition Champions", "Curriculum Champions"]) expect(h).toContain(label);
    expect(h.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(h).not.toMatch(/school|region|district/i);
  });

  it("shows what the reader returned and nothing else, even if a row carried more", () => {
    const leaky = { ...row(), school: "Wesley School", email: "a@example.com", learner_user_id: "11111111-1111-1111-1111-111111111111" };
    const h = html(<BoardTable board={board({ rows: [leaky] })} marketName="Ghana" />);
    expect(h).toContain("Ama M."); expect(h).toContain("91.5"); expect(h).toContain("Up 2"); expect(h).toContain("Elite 10"); expect(h).toContain("published 1 Dec 2026");
    expect(h).toContain(marketClaim("Ghana", "B9", "MASTERY"));
    expect(h).not.toMatch(/Wesley|example\.com|11111111/);
  });

  it("marks shared ranks and gives Elite 10 to the first ten positions only", () => {
    const h = html(<BoardTable board={board()} marketName="Ghana" />);
    expect(h).toContain("12 (shared)"); expect(h).toContain("Down 1");
    expect(h.match(/Elite 10/g)).toHaveLength(1);
  });

  it("says when there is no board", () => {
    const h = html(<BoardTable board={board({ published: false, rows: [] })} marketName="Ghana" />);
    expect(h).toContain("No published board");
    expect(h).not.toContain("<table");
  });

  it("shows a signed-in learner their rank, tells an unlisted one, and shows a visitor nothing", () => {
    const view = (myRank: PublicMyRank) => html(<BoardTable board={board()} marketName="Ghana" myRank={myRank} />);
    expect(view({ visible: true, published: true, rank: 7, display_name: "Yaw K.", value: 80, shared: true, rank_movement: 0, eligible_count: 52 })).toContain("<strong>7</strong> of 52");
    expect(view({ visible: false, published: true })).toContain("You are not listed on this board");
    expect(view({ visible: false })).not.toContain("Your rank");
  });

  it("is not indexed by search engines", () => expect(metadata.robots).toEqual({ index: false, follow: false }));
});
