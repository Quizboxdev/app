import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { BackfillCard, MappingCard, PeriodsCard, RegionsCard } from "./LeagueCards";
import AdminLeaguePage from "@/app/(app)/admin/league/page";

const noop = () => undefined;
const preview = { already_enrolled: 120, not_yet_enrolled: 9, would_create: 6, skipped: { LEVEL_UNKNOWN: 2, MARKET_CONFLICT: 1 }, by_start_basis: { CLASS_JOIN: 4, PROFILE_CREATED: 2 }, by_flag: { NO_SCHOOL: 2, MULTIPLE_CLASSES: 1 }, with_school: 4, with_class: 4 };
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("regions and periods", () => {
  it("lists regions with their districts and offers the two add forms", () => {
    const h = html(<RegionsCard busy={false} onRegion={noop} onDistrict={noop} regions={[{ id: "r1", key: "ashanti", name: "Ashanti", districts: [{ id: "d1", key: "kumasi", name: "Kumasi" }] }]} />);
    expect(h).toContain("Ashanti"); expect(h).toContain("Kumasi"); expect(h).toContain("Add region"); expect(h).toContain("Add district");
  });
  it("offers no district form until a region exists, and says so", () => {
    const h = html(<RegionsCard busy={false} onRegion={noop} onDistrict={noop} regions={[]} />);
    expect(h).toContain("None yet"); expect(h).not.toContain("Add district");
  });
  it("shows terms as dates and asks for the year in the form the database accepts", () => {
    const h = html(<PeriodsCard busy={false} onCreate={noop} periods={[{ id: "p", academic_year: "2026/2027", term: 1, starts_on: "2026-09-01", ends_on: "2026-12-15" }]} />);
    expect(h).toContain("2026/2027, term 1"); expect(h).toContain("2026-09-01"); expect(h).toContain('pattern="[0-9]{4}(/[0-9]{4})?"');
  });
});

describe("linking schools", () => {
  const geo = { schools_to_map: 40, schools_without_region_text: 3, regions: [{ key: "accra", name: "Greater Accra", schools: 25, spellings: 3, exists: false }, { key: "ashanti", name: "Ashanti", schools: 15, spellings: 1, exists: true }], districts: [] };
  it("names the market every school will be linked to, and keeps the button off until the box is ticked", () => {
    const off = html(<MappingCard marketName="Ghana" preview={geo} confirmed={false} busy={false} onCheck={noop} onConfirm={noop} onApply={noop} />);
    expect(off).toContain("Every one of these 40 schools will be linked to Ghana");
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Create and link/);
    expect(off).toContain("Will be created"); expect(off).toContain("Already exists");
    const on = html(<MappingCard marketName="Ghana" preview={geo} confirmed busy={false} onCheck={noop} onConfirm={noop} onApply={noop} />);
    expect(on).not.toMatch(/<button[^>]*disabled=""[^>]*>Create and link/);
  });
  it("shows nothing to confirm before the check has been run", () => {
    const h = html(<MappingCard marketName="Ghana" preview={undefined} confirmed={false} busy={false} onCheck={noop} onConfirm={noop} onApply={noop} />);
    expect(h).toContain("Check what would be created"); expect(h).not.toContain("Create and link");
  });
});

describe("existing learners", () => {
  const card = (over: Partial<Parameters<typeof BackfillCard>[0]> = {}) => html(<BackfillCard marketName="Ghana" preview={preview} result={undefined} reconcile={undefined} confirmed={false} busy={false} onCheck={noop} onConfirm={noop} onApply={noop} onReconcile={noop} {...over} />);
  it("shows the counts, the plain reasons for leaving learners out and what to do about them, and no raw code", () => {
    const h = card();
    expect(h).toContain("6 learners will get an enrolment marked “reconstructed”, 2 of them with no school. 3 will be left out");
    expect(h).toContain("Level not recognised"); expect(h).toContain("School and profile disagree on the market"); expect(h).toContain("Decide which is right");
    expect(h).toContain("Date the class was joined (4)"); expect(h).toContain("No school could be found (2)");
    for (const raw of ["LEVEL_UNKNOWN", "MARKET_CONFLICT", "CLASS_JOIN", "NO_SCHOOL"]) expect(h, raw).not.toContain(raw);
  });
  it("keeps the create button off until confirmed, and off when there is nothing to create", () => {
    expect(card()).toMatch(/<button[^>]*disabled=""[^>]*>Create up to 500 enrolments/);
    expect(card({ confirmed: true })).not.toMatch(/<button[^>]*disabled=""[^>]*>Create up to 500 enrolments/);
    expect(card({ confirmed: true, preview: { ...preview, would_create: 0 } })).toMatch(/<button[^>]*disabled=""[^>]*>Create up to 500 enrolments/);
  });
  it("reports a batch and what is left, and the comparison with student profiles", () => {
    expect(card({ result: { created: 500, remaining: 120 } })).toContain("Created 500. 120 still to do: run it again.");
    expect(card({ result: { created: 20, remaining: 0 } })).toContain("None left to create.");
    const h = card({ reconcile: { current_enrolments: 200, counts: { school_differs: 3, level_differs: 1 }, examples: {} } });
    expect(h).toContain("School differs"); expect(h).toContain("Level differs"); expect(h).not.toContain("school_differs");
    expect(card({ reconcile: { current_enrolments: 1, counts: {}, examples: {} } })).toContain("No differences.");
  });
});

describe("the page", () => {
  it("shows its heading and a loading state first, and no setup controls before markets are known", () => {
    const h = html(<AdminLeaguePage />);
    expect(h).toContain("Academic League setup"); expect(h).toContain("Loading"); expect(h).not.toContain("Add region");
  });
});
