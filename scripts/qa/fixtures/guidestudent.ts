import type { QaFixture } from "../fixture-server";
import { withGuideShell } from "./guidecommon";
import { buildStudentFixture } from "./student";

// Learner screens for the user guides, on the synthetic data of the student fixture.
export function buildGuidestudentFixture(): QaFixture {
  const base = buildStudentFixture();
  const player = base.routes.find((r) => typeof r !== "string" && r.label === "player-feedback")!;
  return withGuideShell(base, "guidestudent", ["/student", "/practise", player, "/student/results", "/student/classroom", "/account", "/support/new"], "Akosua Frimpong");
}
