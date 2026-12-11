import type { QaFixture } from "../fixture-server";
import { withGuideShell } from "./guidecommon";
import { buildSchoolFixture } from "./school";

export function buildGuideschoolFixture(): QaFixture {
  return withGuideShell(buildSchoolFixture(), "guideschool", ["/school", "/school/learners"], "Abena Sarpong");
}
