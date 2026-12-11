import type { QaFixture } from "../fixture-server";
import { withGuideShell } from "./guidecommon";
import { buildTeacherFixture } from "./teacher";

// Teacher screens for the user guides, on the synthetic data of the teacher fixture.
export function buildGuideteacherFixture(): QaFixture {
  const base = buildTeacherFixture();
  return withGuideShell(base, "guideteacher", ["/teacher", "/teacher/classes", "/teacher/assignments", "/teacher/learners", "/teacher/gradebook"], "Ama Mensah");
}
