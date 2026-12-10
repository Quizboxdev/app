import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { PrepareCard, PreviewTable, SnapshotCard } from "./PublicationCards";
import AdminLeaguePublicationPage from "@/app/(app)/admin/league/publication/page";
import type { PublicationItem } from "@/lib/api/league";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { leagueMessage } from "@/lib/league/text";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => undefined;
const item = (over: Partial<PublicationItem> = {}): PublicationItem => ({
  snapshot_id: "s1", status: "DRAFT", category: "MASTERY", level_code: "B9", academic_year: "2025/2026", term: 1, policy_version_no: 3, eligible_count: 52, row_count: 40,
  notes: null, created_at: "2026-12-01T10:00:00Z", approved_at: null, published_at: null, created_by_me: false, approved_by_creator: null, ...over,
});
const card = (over: Partial<PublicationItem> = {}) => html(<SnapshotCard item={item(over)} busy={false} onPreview={noop} onApprove={noop} onPublish={noop} />);

describe("the publication screen", () => {
  it("keeps the public leaderboard switch off by default and draws no controls before data loads", () => {
    expect(DEFAULT_FLAGS.league_public_leaderboard_v1).toBe(false);
    const h = html(<AdminLeaguePublicationPage />);
    expect(h).toContain("Loading");
    expect(h).not.toMatch(/<button|<select/);
  });

  it("offers only the next step the database accepts from each status", () => {
    expect(card()).toContain(">Approve<"); expect(card()).not.toContain(">Publish<");
    const approved = card({ status: "APPROVED" });
    expect(approved).toContain(">Publish<"); expect(approved).not.toContain(">Approve<");
    for (const status of ["PUBLISHED", "RETIRED"] as const) expect(card({ status })).not.toMatch(/>(Approve|Publish)</);
  });

  it("asks for a clear confirmation before publishing", () => {
    const h = card({ status: "APPROVED" });
    expect(h).toContain("shows these names to anyone");
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Publish</);
  });

  it("does not block a drafter from approving, and says the database does not require a second person", () => {
    const h = card({ created_by_me: true });
    expect(h).toContain("does not require a second administrator");
    expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>Approve</);
  });

  it("shows the names, ranks and ties that would be public", () => {
    const h = html(<PreviewTable preview={{ snapshot_id: "s1", status: "DRAFT", rows: [{ rank: 1, display_name: "Ama M.", value: 91.5, shared: true, rank_movement: null }] }} />);
    expect(h).toContain("Ama M."); expect(h).toContain("1 ="); expect(h).toContain("91.5");
  });

  it("explains what a draft needs when there is no policy or term", () => {
    const h = html(<PrepareCard versions={[]} periods={[]} levels={["B9"]} busy={false} onPrepare={noop} />);
    expect(h).toContain("needs an approved scoring policy version");
    expect(h).toMatch(/<button[^>]*disabled=""/);
  });

  it("turns each publication refusal into a sentence", () => {
    for (const code of ["LG_PUBLIC_COHORT_TOO_SMALL", "LG_PUBLIC_SNAPSHOT_NOT_FOUND", "LG_PUBLIC_SNAPSHOT_STATE", "LG_PUBLIC_SNAPSHOT_NOT_APPROVED", "LG_PUBLIC_CATEGORY_UNAVAILABLE", "LG_LEVEL_REQUIRED"]) {
      expect(leagueMessage(code), code).not.toBe("That did not work. Please try again.");
    }
  });
});
