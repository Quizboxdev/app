import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RosterLearner, RosterLevel } from "@/lib/api/league";
import { batchSummary, levelLabel, rosterSummary } from "./text";

const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: {}, error: null }; } }) }));
import { ACTIONS, callFor, classOptions, EMPTY_CHANGE, missingInput, needsConfirm, planChange, runBatch, suggestLevel } from "./roster";

const levels: RosterLevel[] = [{ code: "B7", label: "JHS 1", sequence_no: 7 }, { code: "B8", label: "JHS 2", sequence_no: 8 }, { code: "B9", label: "JHS 3", sequence_no: 9 }];
const enrolment = (level_code: string) => ({ level_code, section: null, class_id: null, class_name: null, verification: "VERIFIED", source: "ADMIN", valid_from: "2026-01-05" });
const L = (name: string, status: RosterLearner["status"], level?: string, suggested: string | null = null): RosterLearner =>
  ({ learner_user_id: name.toLowerCase(), name, is_member: true, status, enrolment: status === "ENROLLED" ? enrolment(level ?? "B7") : null, suggested_level: suggested });
const input = (patch: Partial<typeof EMPTY_CHANGE> = {}) => ({ ...EMPTY_CHANGE, ...patch });

describe("who each action applies to", () => {
  const all = [L("Ama", "ENROLLED", "B7"), L("Kofi", "NOT_ENROLLED"), L("Esi", "ELSEWHERE"), L("Yaw", "ENROLLED", "B9")];
  it("enrols only learners with no enrolment, and says why it leaves the others out", () => {
    const p = planChange("enrol", all, input({ level: "B7" }), levels);
    expect(p.eligible.map((l) => l.name)).toEqual(["Kofi"]);
    expect(p.skipped).toEqual([{ name: "Ama", why: "is already enrolled" }, { name: "Esi", why: "is enrolled at another school, so transfer them instead" }, { name: "Yaw", why: "is already enrolled" }]);
  });
  it("promotes only learners who would move up, and leaves out those at or above the level", () => {
    const p = planChange("promote", all, input({ level: "B8" }), levels);
    expect(p.eligible.map((l) => l.name)).toEqual(["Ama"]);
    expect(p.skipped.map((s) => [s.name, s.why])).toEqual([["Kofi", "has no enrolment yet"], ["Esi", "is enrolled at another school"], ["Yaw", "is already at or above that level"]]);
    expect(planChange("promote", [L("Same", "ENROLLED", "B8")], input({ level: "B8" }), levels).eligible).toEqual([]);
  });
  it("transfers only learners enrolled elsewhere", () => {
    const p = planChange("transfer", all, input(), levels);
    expect(p.eligible.map((l) => l.name)).toEqual(["Esi"]);
    expect(p.skipped.map((s) => s.name)).toEqual(["Ama", "Kofi", "Yaw"]);
  });
  it("ends only current enrolments at this school", () => {
    expect(planChange("end", all, input(), levels).eligible.map((l) => l.name)).toEqual(["Ama", "Yaw"]);
  });
  it("applies each action to exactly one kind of learner, as the table of actions says", () => {
    for (const a of Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>) {
      const ok = planChange(a, all, input({ level: "B8" }), levels).eligible;
      expect(ok.every((l) => l.status === ACTIONS[a].applies), a).toBe(true);
    }
  });
});

describe("what must be filled in and confirmed", () => {
  it("needs a level to enrol or promote, and a reason to end, but nothing to transfer", () => {
    expect(missingInput("enrol", input())).toMatch(/level/);
    expect(missingInput("promote", input())).toMatch(/level/);
    expect(missingInput("enrol", input({ level: "B7" }))).toBe("");
    expect(missingInput("end", input({ reason: "" as never }))).toMatch(/why/);
    expect(missingInput("transfer", input())).toBe("");
  });
  it("asks for a tick before ending an enrolment or changing more than one learner", () => {
    expect(needsConfirm("end", 1)).toBe(true);
    expect(needsConfirm("enrol", 1)).toBe(false);
    expect(needsConfirm("enrol", 2)).toBe(true);
    expect(needsConfirm("promote", 40)).toBe(true);
  });
  it("offers a class only for the chosen level, and every class when no level is chosen", () => {
    const classes = [{ id: "a", name: "7 Gold", level_code: "B7" }, { id: "b", name: "8 Blue", level_code: "b8" }, { id: "c", name: "Mixed", level_code: null }];
    expect(classOptions(classes, "B7").map((c) => c.id)).toEqual(["a", "c"]);
    expect(classOptions(classes, "B8").map((c) => c.id)).toEqual(["b", "c"]);
    expect(classOptions(classes, "").map((c) => c.id)).toEqual(["a", "b", "c"]);
  });
  it("starts the enrol form at the level most of the ticked learners already have on their profile", () => {
    expect(suggestLevel([L("A", "NOT_ENROLLED", undefined, "B8"), L("B", "NOT_ENROLLED", undefined, "B8"), L("C", "NOT_ENROLLED", undefined, "B7")])).toBe("B8");
    expect(suggestLevel([L("A", "NOT_ENROLLED", undefined, "B9"), L("B", "NOT_ENROLLED", undefined, "B7")])).toBe("B7");   // a tie goes to the lower code, so it never depends on order
    expect(suggestLevel([L("A", "NOT_ENROLLED")])).toBe("");
    expect(suggestLevel([L("A", "ENROLLED", "B7", "B9")])).toBe("");
  });
});

describe("running a batch", () => {
  beforeEach(() => { calls.length = 0; });
  it("calls the right database function for each action with the school and the form", async () => {
    const l = L("Kofi", "NOT_ENROLLED");
    await callFor("enrol", "s1", input({ level: "B7", classId: "c1", section: "Blue", on: "2026-12-01" }))(l);
    await callFor("promote", "s1", input({ level: "B8" }))(L("Ama", "ENROLLED"));
    await callFor("transfer", "s1", input({ level: "" }))(L("Esi", "ELSEWHERE"));
    await callFor("end", "s1", input({ reason: "CORRECTION" }))(L("Yaw", "ENROLLED"));
    expect(calls.map((c) => c.fn)).toEqual(["league_enrol", "league_promote", "league_transfer", "league_end_enrolment"]);
    expect(calls[0].args).toMatchObject({ p_learner: "kofi", p_institution: "s1", p_level: "B7", p_class: "c1", p_section: "Blue", p_from: "2026-12-01" });
    expect(calls[1].args).toMatchObject({ p_learner: "ama", p_to_level: "B8", p_on: null });
    expect(calls[2].args).toMatchObject({ p_learner: "esi", p_institution: "s1", p_level: null });
    expect(calls[3].args).toMatchObject({ p_learner: "yaw", p_reason: "CORRECTION", p_on: null });
  });
  it("carries on after a failure and reports each failure by name", async () => {
    const people = [L("Ama", "ENROLLED"), L("Kofi", "ENROLLED"), L("Esi", "ENROLLED")];
    const seen: string[] = [];
    const r = await runBatch(people, async (l) => { seen.push(l.name); if (l.name === "Kofi") throw new Error("This learner has no current enrolment."); });
    expect(seen).toEqual(["Ama", "Kofi", "Esi"]);
    expect(r).toEqual({ done: 2, failed: [{ name: "Kofi", message: "This learner has no current enrolment." }] });
  });
  it("does one learner at a time, so two changes never race each other", async () => {
    let running = 0, most = 0;
    await runBatch([L("A", "ENROLLED"), L("B", "ENROLLED"), L("C", "ENROLLED")], async () => { running += 1; most = Math.max(most, running); await Promise.resolve(); running -= 1; });
    expect(most).toBe(1);
  });
});

describe("what is said afterwards", () => {
  it("says how many were changed, and names the ones that were not, never hiding a partial result", () => {
    expect(batchSummary("Promoted", 3, [])).toBe("Promoted 3 learners.");
    expect(batchSummary("Enrolled", 1, [])).toBe("Enrolled 1 learner.");
    expect(batchSummary("Promoted", 2, [{ name: "Kofi", message: "x" }])).toBe("Promoted 2 learners. 1 could not be changed: Kofi (x)");
    const many = Array.from({ length: 5 }, (_, i) => ({ name: `L${i}`, message: "m" }));
    expect(batchSummary("Promoted", 0, many)).toBe("Promoted 0 learners. 5 could not be changed: L0 (m); L1 (m); L2 (m); and 2 more");
  });
  it("sums the roster in a sentence, and says so when it is empty", () => {
    expect(rosterSummary({ total: 5, enrolled: 2, not_enrolled: 2, elsewhere: 1 })).toBe("5 learners: 2 enrolled, 2 not enrolled, 1 enrolled at another school.");
    expect(rosterSummary({ total: 1, enrolled: 1, not_enrolled: 0, elsewhere: 0 })).toBe("1 learner: 1 enrolled, 0 not enrolled.");
    expect(rosterSummary({ total: 0, enrolled: 0, not_enrolled: 0, elsewhere: 0 })).toMatch(/No learners yet/);
    expect(levelLabel(levels, "B8")).toBe("JHS 2"); expect(levelLabel(levels, "X")).toBe("X"); expect(levelLabel(levels, null)).toBe("—");
  });
});
