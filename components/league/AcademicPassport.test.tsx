import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import AcademicPassportScreen, { PassportView } from "./AcademicPassport";
import StudentPassportPage from "@/app/(app)/student/passport/page";
import ParentPassportPage from "@/app/(app)/parent/passport/page";
import { endReasonText, spanText, verificationText } from "@/lib/league/passport";
import type { AcademicPassport, PassportBest, PassportLevel } from "@/lib/api/league";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const level = (over: Partial<PassportLevel>): PassportLevel => ({ id: "l1", level_code: "B8", section: "A", school: "Accra Academy", valid_from: "2026-09-01T00:00:00Z", valid_to: null, current: true, verification: "VERIFIED", end_reason: null, ...over });
const best = (over: Partial<PassportBest>): PassportBest => ({ scope: "SCHOOL", label: "School Maths champion", material: "GOLD", rank: 1, eligible_cohort: 90, level_code: "B8", subject_code: "MATH", awarded_at: "2026-12-10T08:00:00Z", period: { academic_year: "2026/2027", term: 1 }, ...over });
const passport = (over: Partial<AcademicPassport>): AcademicPassport => ({ authorized: true, counts: { enrolments: 2, schools: 2, finalized_badges: 1 }, levels: [level({}), level({ id: "l0", level_code: "B7", school: "Tema Prep", valid_from: "2025-09-01T00:00:00Z", valid_to: "2026-07-15T00:00:00Z", current: false, end_reason: "TRANSFER", verification: "SELF_DECLARED" })], highest_by_scope: [best({})], ...over });

describe("academic passport view", () => {
  it("writes verification, end reasons and spans in plain words", () => {
    expect(verificationText("VERIFIED")).toBe("Confirmed by the school");
    expect(verificationText("RECONSTRUCTED")).toBe("Rebuilt from earlier records");
    expect(endReasonText("PROMOTION")).toBe("Moved up a level"); expect(endReasonText(null)).toBe("");
    expect(spanText({ valid_from: "2026-09-01T00:00:00Z", valid_to: null, current: true })).toBe("Sep 2026 to now");
    expect(spanText({ valid_from: "2025-09-01T00:00:00Z", valid_to: "2026-07-15T00:00:00Z", current: false })).toBe("Sep 2025 to Jul 2026");
    expect(spanText({ valid_from: "bad", valid_to: null, current: true })).toBe("Dates not recorded");
  });
  it("shows levels newest first as given, with current and past marked, and the best badges", () => {
    const h = html(<PassportView who="You" passport={passport({})} />);
    expect(h.indexOf("Level B8")).toBeLessThan(h.indexOf("Level B7"));
    expect(h).toContain('data-level-current="yes"'); expect(h).toContain('data-level-current="no"');
    expect(h).toContain("Accra Academy"); expect(h).toContain("Tema Prep"); expect(h).toContain("Moved to another school"); expect(h).toContain("Entered by the learner or a parent");
    expect(h).toContain("School Maths champion"); expect(h).toContain("Rank 1 of 90"); expect(h).toContain("Passport totals");
  });
  it("shows no reason, no creator and no other learner fields", () => {
    const h = html(<PassportView who="You" passport={passport({})} />);
    expect(h).not.toMatch(/reason|created by|class id|market/i);
  });
  it("says so when a section has nothing, and when there is nothing at all", () => {
    expect(html(<PassportView who="You" passport={passport({ highest_by_scope: [] })} />)).toContain("No confirmed badge yet");
    expect(html(<PassportView who="You" passport={passport({ levels: [] })} />)).toContain("No level has been recorded");
    expect(html(<PassportView who="Ama" passport={passport({ levels: [], highest_by_scope: [], counts: { enrolments: 0, schools: 0, finalized_badges: 0 } })} />)).toContain("Nothing in the passport yet");
  });
  it("shows a not-allowed state with no data", () => {
    const h = html(<PassportView who="Ama" passport={{ authorized: false, counts: null, levels: [], highest_by_scope: [] }} />);
    expect(h).toContain("not available to you"); expect(h).not.toContain("Passport totals"); expect(h).not.toContain("Level ");
  });
});

describe("the two passport pages", () => {
  it("render a header and the loading state before anything is known", () => {
    const s = html(<StudentPassportPage />); const p = html(<ParentPassportPage />);
    expect(s).toContain("My academic passport"); expect(s).toContain("Loading the academic passport"); expect(s).not.toContain("data-level-current");
    expect(p).toContain("Academic passport"); expect(p).toContain("Loading the academic passport");
  });
  it("renders the screen in both modes on first paint without throwing", () => {
    expect(html(<AcademicPassportScreen mode="learner" />)).toContain("Loading");
    expect(html(<AcademicPassportScreen mode="parent" />)).toContain("Loading");
  });
});
