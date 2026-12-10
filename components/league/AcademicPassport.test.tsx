import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import AcademicPassportScreen, { ActivityView, GrowthView, MasteryView, PassportView } from "./AcademicPassport";
import StudentPassportPage from "@/app/(app)/student/passport/page";
import ParentPassportPage from "@/app/(app)/parent/passport/page";
import { changeText, endReasonText, pctText, spanText, verificationText } from "@/lib/league/passport";
import type { AcademicPassport, PassportActivity, PassportBest, PassportGrowth, PassportLevel, PassportMastery } from "@/lib/api/league";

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

const mastery = (over: Partial<PassportMastery>): PassportMastery => ({ authorized: true, counts: { periods: 1, subjects: 2 }, periods: [{ period: { academic_year: "2025/2026", term: 3 }, qmi: { value: 72.5, computed_at: "2026-07-20T10:00:00Z" },
  subjects: [{ title: "Mathematics", weight: 40, status: "OFFICIAL", mastery: 80, accuracy_pct: 80, coverage_pct: 100, counted_questions: 20, required_questions: 20 }, { title: "English", weight: 30, status: "PROVISIONAL", mastery: null, accuracy_pct: 70, coverage_pct: 60, counted_questions: 9, required_questions: 15 }] }], ...over });

describe("subject history view", () => {
  it("shows each finished term with its overall result and each subject as the database gave it", () => {
    const h = html(<MasteryView mastery={mastery({})} />);
    expect(h).toContain("Subject history"); expect(h).toContain("2025/2026 · Term 3"); expect(h).toContain("Overall mastery 72.5%");
    expect(h).toContain("Mathematics"); expect(h).toContain("Mastery 80%"); expect(h).toContain("20 of 20 questions counted");
    expect(h).toContain('data-subject-status="PROVISIONAL"'); expect(h).toContain("Not enough evidence yet"); expect(h).toContain("accuracy so far 70%");
  });
  it("never shows a mastery figure for a subject without enough evidence", () => {
    const h = html(<MasteryView mastery={mastery({})} />);
    expect(h.match(/Mastery \d/g)).toHaveLength(1);
  });
  it("says so when there is nothing yet, or when it is not available", () => {
    expect(html(<MasteryView mastery={mastery({ periods: [] })} />)).toContain("No finished term has an official result yet");
    const denied = html(<MasteryView mastery={{ authorized: false, counts: null, periods: [] }} />);
    expect(denied).toContain("not available to you"); expect(denied).not.toContain("Overall mastery");
  });
  it("writes percentages simply", () => { expect(pctText(72.46)).toBe("72.5%"); expect(pctText(100)).toBe("100%"); expect(pctText(null)).toBe("–"); });
});

const activity = (over: Partial<PassportActivity>): PassportActivity => ({ authorized: true, counts: { answers: 12, active_days: 5 }, periods: [
  { period: { academic_year: "2026/2027", term: 1 }, streams: [{ stream: "PRACTICE", answered: 8, correct: 6, incorrect: 2, unanswered: 1, accuracy_pct: 75, active_days: 3 }, { stream: "COMPETITION", answered: 4, correct: 2, incorrect: 2, unanswered: 0, accuracy_pct: null, active_days: 1 }] },
  { period: null, streams: [{ stream: "PRACTICE", answered: 1, correct: 1, incorrect: 0, unanswered: 0, accuracy_pct: 100, active_days: 1 }] }], ...over });

describe("activity view", () => {
  it("shows each term and stream in plain words, with a skipped note only when there are some", () => {
    const h = html(<ActivityView activity={activity({})} />);
    expect(h).toContain("Practice and competition activity"); expect(h).toContain("12 answers on 5 days in all"); expect(h).toContain("2026/2027 · Term 1");
    expect(h).toContain("Practice"); expect(h).toContain("Competitions"); expect(h).toContain("8 answered · 6 correct · 1 skipped · 75%");
    expect(h).toContain("4 answered · 2 correct"); expect(h.match(/skipped/g)).toHaveLength(1); expect(h).toContain("1 day"); expect(h).toContain("3 days");
    expect(h).toContain("Not tied to a term"); expect(h).toContain('data-activity-stream="COMPETITION"');
  });
  it("calls itself a record of activity and never a score or rank", () => {
    const h = html(<ActivityView activity={activity({})} />);
    expect(h).toContain("not a ranking score"); expect(h).not.toMatch(/rank \d/i);
  });
  it("says so when there is nothing, or when it is not available", () => {
    expect(html(<ActivityView activity={activity({ periods: [] })} />)).toContain("No activity has been recorded yet");
    const denied = html(<ActivityView activity={{ authorized: false, counts: null, periods: [] }} />);
    expect(denied).toContain("not available to you"); expect(denied).not.toContain("answers on");
  });
});

const growthOf = (over: Partial<PassportGrowth>): PassportGrowth => ({ authorized: true, counts: { comparisons: 2 }, growth: [
  { period: { academic_year: "2025/2026", term: 2 }, baseline_period: { academic_year: "2025/2026", term: 1 }, change: -3, baseline_value: 68, current_value: 65, computed_at: "2026-02-01T10:00:00Z" },
  { period: { academic_year: "2025/2026", term: 1 }, baseline_period: { academic_year: "2024/2025", term: 1 }, change: 8, baseline_value: 60, current_value: 68, computed_at: "2026-01-05T10:00:00Z" }], ...over });

describe("growth view", () => {
  it("writes the change in plain words, with a plain sign and a singular point", () => {
    expect(changeText(8)).toBe("+8 points"); expect(changeText(-3)).toBe("−3 points"); expect(changeText(1)).toBe("+1 point"); expect(changeText(0)).toBe("No change"); expect(changeText(2.46)).toBe("+2.5 points");
  });
  it("shows each comparison with both terms, both overall figures and the change", () => {
    const h = html(<GrowthView growth={growthOf({})} />);
    expect(h).toContain("Growth between terms"); expect(h).toContain("2025/2026 · Term 1"); expect(h).toContain("2025/2026 · Term 2"); expect(h).toContain("68% to 65%");
    expect(h).toContain("−3 points"); expect(h).toContain("+8 points"); expect(h).toContain('data-growth-direction="down"'); expect(h).toContain('data-growth-direction="up"');
  });
  it("says so when there is nothing, or when it is not available", () => {
    expect(html(<GrowthView growth={growthOf({ growth: [] })} />)).toContain("No growth result has been confirmed yet");
    const denied = html(<GrowthView growth={{ authorized: false, counts: null, growth: [] }} />);
    expect(denied).toContain("not available to you"); expect(denied).not.toContain("data-growth-direction");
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
