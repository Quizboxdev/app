import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { RunPicker, RunResult } from "./BadgeIssueCards";
import AdminLeagueBadgeIssuePage from "@/app/(app)/admin/league/badges/issue/page";
import type { BadgeRunPreview } from "@/lib/api/league";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { leagueMessage } from "@/lib/league/text";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => undefined;
const row = (over: Partial<BadgeRunPreview["rows"][number]> = {}) => ({ name: "Ama Mensah", rank: 1, shared: false, credential_id: null, award_status: null, award_rank: null, ...over });
const preview = (over: Partial<BadgeRunPreview> = {}): BadgeRunPreview => ({
  definition_key: "CLASS_BRONZE", badge: "Bronze Q-Badge", material: "BRONZE", cohort: 12, minimum_cohort: 10, maximum_rank: 40, fingerprint: "abc", awards_not_matching: 0, rows: [row()], ...over,
});
const result = (over: Partial<BadgeRunPreview> = {}) => html(<RunResult preview={preview(over)} busy={false} onIssue={noop} />);
const picker = (over: Partial<React.ComponentProps<typeof RunPicker>> = {}) => html(<RunPicker
  options={[{ version_id: "v", period_id: "p", index: "QMI", level_code: "B7", market: "Ghana", academic_year: "2025/2026", term: 1, policy: "League policy", version_no: 2 }]}
  run={0} scope="CLASS" group="" groups={[{ id: "g", name: "School A · B7", cohort: 12 }]} busy={false} onRun={noop} onScope={noop} onGroup={noop} onPreview={noop} {...over} />);

describe("the badge issuing screen", () => {
  it("ships off and draws no controls before data loads", () => {
    expect(DEFAULT_FLAGS.league_badge_issuing_v1).toBe(false);
    const h = html(<AdminLeagueBadgeIssuePage />);
    expect(h).toContain("Loading");
    expect(h).not.toMatch(/<button|<select/);
  });

  it("needs a group before looking, except for the national badge, and offers no subject badge", () => {
    expect(picker()).toMatch(/<button[^>]*disabled=""[^>]*>See who/);
    expect(picker({ group: "g" })).not.toMatch(/<button[^>]*disabled=""[^>]*>See who/);
    const national = picker({ scope: "NATIONAL_OVERALL", groups: undefined });
    expect(national).not.toContain("bi-group");
    expect(national).not.toMatch(/<button[^>]*disabled=""[^>]*>See who/);
    expect(national).not.toMatch(/subject/i);
    expect(picker()).toContain("Ghana · 2025/2026 term 1 · B7 · Mastery · League policy v2");
  });

  it("asks for a confirmation before issuing, and counts only those who will receive one", () => {
    const h = result({ rows: [row(), row({ name: "Kofi", rank: 2, held: true }), row({ name: "Efua", rank: 3, credential_id: "QB-1", award_status: "FINALIZED", award_rank: 5 })] });
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Issue 1 badge</);
    expect(h).toContain("it can be revoked but not deleted");
    expect(h).toContain("On hold, not issued"); expect(h).toContain("Already issued (QB-1, at rank 5)");
  });

  it("offers no issue button when there is nothing to issue or the group is too small", () => {
    expect(result({ rows: [row({ credential_id: "QB-1", award_status: "REVOKED", award_rank: 1 })] })).not.toContain("<button");
    const small = result({ cohort: 9, rows: [] });
    expect(small).toContain("At least 10 are needed"); expect(small).not.toContain("<button");
  });

  it("warns about earlier awards that no longer match, and explains a changed list in plain words", () => {
    expect(result({ awards_not_matching: 2 })).toContain("no longer match");
    expect(leagueMessage("LG_BADGE_RUN_CHANGED")).toContain("Check the list again");
  });
});
