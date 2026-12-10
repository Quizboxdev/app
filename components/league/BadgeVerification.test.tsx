import { renderToStaticMarkup } from "react-dom/server";
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));
vi.mock("@/lib/api/core", () => ({ loadFlags: () => Promise.resolve({}) }));

import { BadgeCheckResult } from "./BadgeCheck";
import { SharingList } from "./BadgeSharing";
import StudentSharing from "@/app/(app)/student/badge-sharing/page";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { isProtectedPath } from "@/lib/auth/guard";
import { leagueMessage } from "@/lib/league/text";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => undefined;
const award = { award_id: "a1", credential_id: "QB-ABC", badge: "Bronze Q-Badge", rank: 2, status: "FINALIZED", shared: false };

describe("badge sharing and checking screens", () => {
  it("ships off and shows nothing before the switch is known", () => {
    expect(DEFAULT_FLAGS.league_badge_verification_v1).toBe(false);
    const h = html(<StudentSharing />);
    expect(h).toContain("Loading"); expect(h).not.toContain("<button");
  });

  it("puts the check page outside sign-in", () => {
    expect(existsSync("app/(public)/verify-badge/page.tsx")).toBe(true);
    expect(isProtectedPath("/verify-badge")).toBe(false);
  });

  it("offers sharing only to someone who may, and stopping to anyone looking", () => {
    expect(html(<SharingList data={{ may_share: true, awards: [award] }} busy={false} mode="parent" onShare={noop} />)).toContain("Share this badge");
    const minor = html(<SharingList data={{ may_share: false, awards: [award] }} busy={false} mode="learner" onShare={noop} />);
    expect(minor).not.toContain("Share this badge"); expect(minor).toContain("A parent or guardian can turn sharing on");
    const shared = html(<SharingList data={{ may_share: false, awards: [{ ...award, shared: true }] }} busy={false} mode="learner" onShare={noop} />);
    expect(shared).toContain("Stop sharing"); expect(shared).toContain("/verify-badge?code=QB-ABC");
    expect(html(<SharingList data={{ may_share: true, awards: [{ ...award, status: "REVOKED" }] }} busy={false} mode="parent" onShare={noop} />)).not.toContain("Share this badge");
  });

  it("says plainly what a check found, without a name", () => {
    expect(html(<BadgeCheckResult result={{ found: false }} />)).toContain("No shared badge has this code");
    const h = html(<BadgeCheckResult result={{ found: true, status: "REVOKED", credential_id: "QB-ABC", badge: "Bronze Q-Badge", material: "BRONZE", rank: 2, group_size: 20, academic_year: "2025/2026", term: 1, market: "Ghana", awarded_on: "2026-12-10" }} />);
    expect(h).toContain("withdrawn"); expect(h).toContain("Rank 2 of 20"); expect(h).toContain("does not show whose badge");
  });

  it("explains the refusals", () => {
    for (const code of ["LG_BADGE_SHARE_NEEDS_GUARDIAN", "LG_BADGE_NOT_SHAREABLE"]) expect(leagueMessage(code), code).not.toBe("That did not work. Please try again.");
  });
});
