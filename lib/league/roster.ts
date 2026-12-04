import * as league from "@/lib/api/league";
import type { RosterClass, RosterLearner, RosterLevel, RosterStatus } from "@/lib/api/league";

// What a school can do to the learners it ticked. Pure rules, kept apart from the screen so each can be tested. The database repeats every check; these only decide
// what to offer and what to leave out of a batch, so a person is told before they press the button, not after.
export type RosterAction = "enrol" | "promote" | "transfer" | "end";
export type ChangeInput = { level: string; classId: string; section: string; on: string; reason: "WITHDRAWN" | "CORRECTION" };
export const EMPTY_CHANGE: ChangeInput = { level: "", classId: "", section: "", on: "", reason: "WITHDRAWN" };

export const ACTIONS: Record<RosterAction, { label: string; help: string; applies: RosterStatus; verb: string; success: string }> = {
  enrol: { label: "Enrol", help: "Gives learners who have no enrolment a level, and optionally a class and section.", applies: "NOT_ENROLLED", verb: "Enrol", success: "Enrolled" },
  promote: { label: "Promote", help: "Moves enrolled learners up to a higher level. The old enrolment is closed, not changed.", applies: "ENROLLED", verb: "Promote", success: "Promoted" },
  transfer: { label: "Transfer here", help: "Moves learners who are enrolled at another school to this one. Their results stay with the old school.", applies: "ELSEWHERE", verb: "Transfer", success: "Transferred" },
  end: { label: "End enrolment", help: "Closes the current enrolment without starting another. The history stays.", applies: "ENROLLED", verb: "End", success: "Ended the enrolment of" },
};

const WRONG_STATUS: Record<RosterAction, Record<RosterStatus, string>> = {
  enrol: { ENROLLED: "is already enrolled", NOT_ENROLLED: "", ELSEWHERE: "is enrolled at another school, so transfer them instead" },
  promote: { ENROLLED: "", NOT_ENROLLED: "has no enrolment yet", ELSEWHERE: "is enrolled at another school" },
  transfer: { ENROLLED: "is already enrolled here", NOT_ENROLLED: "has no enrolment to move, so enrol them instead", ELSEWHERE: "" },
  end: { ENROLLED: "", NOT_ENROLLED: "has no enrolment to end", ELSEWHERE: "is enrolled at another school" },
};

const seq = (levels: RosterLevel[], code: string | null | undefined) => levels.find((l) => l.code === code)?.sequence_no;

// Splits the ticked learners into those the action can be applied to and those it cannot, each with a reason.
export function planChange(action: RosterAction, learners: RosterLearner[], input: ChangeInput, levels: RosterLevel[]) {
  const eligible: RosterLearner[] = [], skipped: Array<{ name: string; why: string }> = [];
  for (const l of learners) {
    let why = WRONG_STATUS[action][l.status];
    if (!why && action === "promote") {
      const from = seq(levels, l.enrolment?.level_code), to = seq(levels, input.level);
      if (from === undefined || to === undefined || to <= from) why = "is already at or above that level";
    }
    if (why) skipped.push({ name: l.name, why }); else eligible.push(l);
  }
  return { eligible, skipped };
}

// What is still missing before the action can run; empty when it can.
export function missingInput(action: RosterAction, input: ChangeInput): string {
  if ((action === "enrol" || action === "promote") && !input.level) return "Choose a level.";
  if (action === "end" && !input.reason) return "Choose why the enrolment is ending.";
  return "";
}

// Ending an enrolment, or changing several people at once, needs a tick first.
export const needsConfirm = (action: RosterAction, count: number) => action === "end" || count > 1;

// A class is offered only when it is for the chosen level (or for no particular level).
export const classOptions = (classes: RosterClass[], level: string) => classes.filter((c) => !level || !c.level_code || c.level_code.toUpperCase() === level.toUpperCase());

// The level most of the ticked, not-yet-enrolled learners already have on their profile; the form starts there.
export function suggestLevel(learners: RosterLearner[]): string {
  const count = new Map<string, number>();
  for (const l of learners) if (l.status === "NOT_ENROLLED" && l.suggested_level) count.set(l.suggested_level, (count.get(l.suggested_level) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
}

// Applies one change to one learner through the database function that checks it.
export function callFor(action: RosterAction, school: string, input: ChangeInput): (l: RosterLearner) => Promise<unknown> {
  const on = input.on || null;
  switch (action) {
    case "enrol": return (l) => league.enrol({ learner: l.learner_user_id, school, level: input.level, classId: input.classId, section: input.section, from: on });
    case "promote": return (l) => league.promote({ learner: l.learner_user_id, toLevel: input.level, classId: input.classId, section: input.section, on });
    case "transfer": return (l) => league.transfer({ learner: l.learner_user_id, school, level: input.level, classId: input.classId, section: input.section, on });
    case "end": return (l) => league.endEnrolment(l.learner_user_id, input.reason, on);
  }
}

// One learner at a time, each in its own database transaction, so a failure stops nobody else and every failure is reported by name.
export async function runBatch(learners: RosterLearner[], call: (l: RosterLearner) => Promise<unknown>) {
  const failed: Array<{ name: string; message: string }> = [];
  let done = 0;
  for (const l of learners) {
    try { await call(l); done += 1; }
    catch (e) { failed.push({ name: l.name, message: e instanceof Error ? e.message : "That did not work." }); }
  }
  return { done, failed };
}
