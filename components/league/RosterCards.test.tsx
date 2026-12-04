import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { ChangeCard, CountsCard, RosterTable } from "./RosterCards";
import RosterScreen from "./RosterScreen";
import LeagueRosterPage from "@/app/(app)/league/roster/page";
import { EMPTY_CHANGE } from "@/lib/league/roster";
import type { Roster, RosterLearner } from "@/lib/api/league";
import { LEAGUE_MESSAGES } from "@/lib/league/text";

const noop = () => undefined;
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const enrolment = { level_code: "B7", section: "Blue", class_id: "c1", class_name: "7 Gold", verification: "VERIFIED", source: "SCHOOL_STAFF", valid_from: "2026-01-05T00:00:00" };
const learners: RosterLearner[] = [
  { learner_user_id: "u1", name: "Ama Mensah", is_member: true, status: "ENROLLED", enrolment, suggested_level: null },
  { learner_user_id: "u2", name: "Kofi Boateng", is_member: true, status: "NOT_ENROLLED", enrolment: null, suggested_level: "B8" },
  { learner_user_id: "u3", name: "Esi Owusu", is_member: true, status: "ELSEWHERE", enrolment: null, suggested_level: null },
  { learner_user_id: "u4", name: "Yaw Asare", is_member: false, status: "ENROLLED", enrolment: { ...enrolment, verification: "SELF_DECLARED", class_id: null, class_name: null, section: null }, suggested_level: null },
];
const roster: Roster = {
  school: { id: "s1", name: "Accra Academy", market_id: "m1" }, counts: { total: 4, enrolled: 2, not_enrolled: 1, elsewhere: 1 }, learners,
  classes: [{ id: "c1", name: "7 Gold", level_code: "B7" }, { id: "c2", name: "8 Blue", level_code: "B8" }],
  levels: [{ code: "B7", label: "JHS 1", sequence_no: 7 }, { code: "B8", label: "JHS 2", sequence_no: 8 }],
};
const table = (over: Partial<Parameters<typeof RosterTable>[0]> = {}) => html(<RosterTable roster={roster} rows={learners} selected={new Set()} filter="" query="" hidden={0} onFilter={noop} onQuery={noop} onToggle={noop} onToggleAll={noop} {...over} />);
const change = (picked: RosterLearner[], over: Partial<Parameters<typeof ChangeCard>[0]> = {}) =>
  html(<ChangeCard roster={roster} picked={picked} action="enrol" input={EMPTY_CHANGE} confirmed={false} busy={false} onAction={noop} onInput={noop} onConfirm={noop} onRun={noop} {...over} />);

describe("the counts", () => {
  it("names the school and says how many learners are in each state", () => {
    const h = html(<CountsCard roster={roster} />);
    expect(h).toContain("Accra Academy"); expect(h).toContain("4 learners: 2 enrolled, 1 not enrolled, 1 enrolled at another school.");
  });
});

describe("the learner table", () => {
  it("shows each learner's state, level, class and how the record is proven, with a tick box labelled by name", () => {
    const h = table();
    for (const t of ["Ama Mensah", "Enrolled elsewhere", "Not enrolled", "JHS 1", "7 Gold · Blue", "Verified by the school", "Declared by the learner", "since 2026-01-05", "Tick Ama Mensah", "Tick every learner shown"]) expect(h, t).toContain(t);
  });
  it("shows the level from the profile in grey for someone not yet enrolled, and says when a member has left", () => {
    const h = table();
    expect(h).toContain("JHS 2 (from profile)"); expect(h).toContain("No longer an active student of the school");
  });
  it("shows no detail of another school for a learner enrolled elsewhere", () => {
    const row = table({ rows: [learners[2]] });
    expect(row).toContain("Esi Owusu"); expect(row).not.toContain("JHS");
  });
  it("ticks the boxes it is told to, and the header box only when every shown learner is ticked", () => {
    expect((table({ selected: new Set(["u1"]) }).match(/checked=""/g) ?? []).length).toBe(1);
    expect((table({ selected: new Set(["u1", "u2", "u3", "u4"]) }).match(/checked=""/g) ?? []).length).toBe(5);
  });
  it("says so when nothing matches, and says there are more on other pages", () => {
    expect(table({ rows: [] })).toContain("Clear the search or the filter.");
    expect(html(<RosterTable roster={{ ...roster, counts: { total: 0, enrolled: 0, not_enrolled: 0, elsewhere: 0 }, learners: [] }} rows={[]} selected={new Set()} filter="" query="" hidden={0} onFilter={noop} onQuery={noop} onToggle={noop} onToggleAll={noop} />)).toContain("Students appear here once they join the school.");
    expect(table({ hidden: 150 })).toContain("150 more learners are on other pages.");
    expect(table({ hidden: 1 })).toContain("1 more learner is on other pages.");
  });
});

describe("the change card", () => {
  it("warns that a later profile or class change may update the League record", () => {
    expect(change([learners[1]])).toContain("may be updated to follow it");
  });
  it("asks for a selection first", () => { expect(change([])).toContain("Tick one or more learners above"); });
  it("lets one not-yet-enrolled learner be enrolled without a confirmation tick, once a level is chosen", () => {
    const h = change([learners[1]], { input: { ...EMPTY_CHANGE, level: "B8" } });
    expect(h).toContain("1 of 1"); expect(h).not.toContain("I have checked the list");
    expect(h).toMatch(/<button[^>]*class="qb-btn"[^>]*>Enrol 1 learner<\/button>/); expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>Enrol 1 learner/);
  });
  it("keeps the button off until a level is chosen, and says what is missing", () => {
    const h = change([learners[1]]);
    expect(h).toContain("Choose a level."); expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Enrol 1 learner/);
  });
  it("offers only the classes for the chosen level", () => {
    const h = change([learners[1]], { input: { ...EMPTY_CHANGE, level: "B8" } });
    expect(h).toContain("8 Blue"); expect(h).not.toContain("7 Gold");
  });
  it("tells staff who will be left out and why, and counts only the learners the action applies to", () => {
    const h = change(learners, { input: { ...EMPTY_CHANGE, level: "B8" } });
    expect(h).toContain("1 of 4"); expect(h).toContain("Ama Mensah is already enrolled"); expect(h).toContain("Esi Owusu is enrolled at another school, so transfer them instead");
  });
  it("needs a tick for ending an enrolment, even for one learner, and for changing several at once", () => {
    const end = change([learners[0]], { action: "end" });
    expect(end).toContain("I have checked the list"); expect(end).toMatch(/<button[^>]*disabled=""[^>]*>End 1 learner/);
    expect(change([learners[0]], { action: "end", confirmed: true })).not.toMatch(/<button[^>]*disabled=""[^>]*>End 1 learner/);
    const two = change([learners[0], learners[3]], { action: "end", confirmed: true });
    expect(two).toContain("End 2 learners"); expect(two).not.toMatch(/<button[^>]*disabled=""[^>]*>End 2 learners/);
  });
  it("offers the two reasons for ending in plain words, and explains the chosen one", () => {
    const h = change([learners[0]], { action: "end" });
    expect(h).toContain("Left the school"); expect(h).toContain("Entered by mistake"); expect(h).toContain("The learner is no longer at this school.");
  });
  it("disables everything while a change is running, and when nothing ticked applies", () => {
    expect(change([learners[1]], { input: { ...EMPTY_CHANGE, level: "B8" }, busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>Enrol 1 learner/);
    expect(change([learners[0]], { input: { ...EMPTY_CHANGE, level: "B8" } })).toMatch(/<button[^>]*disabled=""[^>]*>Enrol\s+learners/);
  });
});

describe("the page", () => {
  it("renders a loading state first and never a database code", () => {
    const h = html(<LeagueRosterPage />);
    expect(h).toContain("Academic League roster"); expect(h).toContain("Loading");
    expect(html(<RosterScreen />)).not.toMatch(/LG_[A-Z]/);
  });
  it("has a sentence, not a code, for the case where a school is not yet in a market", () => { expect(LEAGUE_MESSAGES.LG_MARKET_UNKNOWN).toMatch(/administrator/); });
});
