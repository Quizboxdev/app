"use server";

import { cleanDate, cleanId, curriculumConsoleClient, type DrillReport, type LearnerReport, type SufficiencyReport } from "./data";

export async function loadLearnerEvidence(_previous: LearnerReport | null, form: FormData): Promise<LearnerReport> {
  const client = await curriculumConsoleClient();
  if (!client) return { notice: "The curriculum console is unavailable." };

  const learner = cleanId(form.get("learner"));
  const version = cleanId(form.get("version"));
  const period = cleanId(form.get("period"));
  const node = cleanId(form.get("node"));
  const on = cleanDate(form.get("on"));
  if (!learner || !version || !period) return { notice: "Enter a valid learner ID and choose a term and policy version." };

  const scope = { p_version: version, p_period: period, p_learner: learner, p_node: node };
  const [{ data: drill, error: drillError }, { data: sufficiency, error: evidenceError }] = await Promise.all([
    client.rpc("league_curriculum_drilldown", { ...scope, p_limit: 100 }),
    client.rpc("league_curriculum_sufficiency", { ...scope, p_on: on }),
  ]);
  if (drillError?.message.includes("QB_FEATURE_DISABLED") || evidenceError?.message.includes("QB_FEATURE_DISABLED")) {
    return { notice: "Drill-down and evidence sufficiency must both be enabled to inspect a learner." };
  }
  if (drillError || evidenceError || !drill || !sufficiency) return { notice: "The selected learner and policy scope could not be loaded." };
  if (drill.problems?.length || sufficiency.problems?.length) return { notice: "The scoring policy has unresolved setup problems." };
  return { learner, drill: drill as DrillReport, sufficiency: sufficiency as SufficiencyReport };
}
