import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { SnapshotCard } from "./PublicationCards";
import { RevokeAward } from "./RevokeAward";
import type { PublicationItem } from "@/lib/api/league";
import { leagueMessage } from "@/lib/league/text";

const noop = () => undefined;
const item = (status: PublicationItem["status"]): PublicationItem => ({
  snapshot_id: "s1", status, category: "MASTERY", level_code: "B9", academic_year: "2025/2026", term: 1, policy_version_no: 3, eligible_count: 52, row_count: 40,
  notes: null, created_at: "2026-12-01T10:00:00Z", approved_at: null, published_at: null, created_by_me: false, approved_by_creator: null,
});
const card = (status: PublicationItem["status"]) => renderToStaticMarkup(<SnapshotCard item={item(status)} busy={false} onPreview={noop} onApprove={noop} onPublish={noop} onRetire={noop} />);

describe("take-down and revoke controls", () => {
  it("offers take-down for an approved or public board, and not before a reason is given", () => {
    for (const status of ["APPROVED", "PUBLISHED"] as const) expect(card(status)).toMatch(/<button[^>]*disabled=""[^>]*>Take down</);
    for (const status of ["DRAFT", "RETIRED"] as const) expect(card(status)).not.toContain("Take down");
    expect(card("APPROVED")).not.toContain("cannot be taken down");
  });

  it("asks for a reason before revoking", () => {
    const h = renderToStaticMarkup(<RevokeAward award="a1" credential="QB-1" />);
    expect(h).toContain("Revoke this badge");
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Revoke</);
  });

  it("explains the refusals in plain words", () => {
    for (const code of ["LG_PUBLIC_REASON_REQUIRED", "LG_BADGE_REVOCATION_REASON_REQUIRED"]) expect(leagueMessage(code), code).not.toBe("That did not work. Please try again.");
  });
});
