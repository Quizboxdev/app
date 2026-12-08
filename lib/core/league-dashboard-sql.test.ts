import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208040000_league_dashboard_insights.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_dashboard_insights.sql", "utf8");

describe("Academic League dashboard insights contract", () => {
  it("is default-off and dependency guarded", () => {
    expect(migration).toContain("flags.league_dashboard_insights_v1");
    expect(migration).toContain("quizbox_league.require_dashboard_insights_on");
    for (const flag of ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_descriptive", "flags.league_time_to_finish", "flags.league_scoring_mastery", "flags.league_scoring_indices"]) {
      expect(migration).toContain(`quizbox_core.flag('${flag}')`);
    }
  });

  it("provides only authorized aggregate readers", () => {
    expect(migration).toContain("public.league_dashboard_periods");
    expect(migration).toContain("public.league_dashboard_for");
    expect(migration).toContain("quizbox_league.sees_all(p_learner)");
    for (const reader of ["public.league_metrics_for", "public.league_time_for", "public.league_mastery_for", "public.league_indices_for", "public.league_growth_for"]) expect(migration).toContain(reader);
    expect(migration).toContain("grant execute on function public.league_dashboard_periods");
    expect(migration).not.toMatch(/grant\s+select\s+on\s+quizbox_league\./i);
  });

  it("has a reversible flag and both public functions", () => {
    for (const name of ["league_dashboard_insights_v1", "league_dashboard_periods", "league_dashboard_for", "require_dashboard_insights_on"]) expect(rollback).toContain(name);
  });
});
