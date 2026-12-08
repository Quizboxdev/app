import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208050000_league_school_dashboard.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_school_dashboard.sql", "utf8");

describe("Academic League school dashboard contract", () => {
  it("is default-off and dependency guarded", () => {
    expect(migration).toContain("flags.league_school_dashboard_v1");
    expect(migration).toContain("quizbox_league.require_school_dashboard_on");
    for (const flag of ["flags.league_dashboard_insights_v1", "flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_descriptive", "flags.league_time_to_finish"]) {
      expect(migration).toContain(`quizbox_core.flag('${flag}')`);
    }
  });

  it("authorizes verified school staff and returns aggregates only", () => {
    expect(migration).toContain("public.league_school_dashboard_periods");
    expect(migration).toContain("public.league_school_dashboard_for");
    expect(migration).toContain("quizbox_league.staff_of(p_institution)");
    expect(migration).toContain("e.verification = 'VERIFIED'");
    expect(migration).toContain("'raw_answers_exposed', false");
    expect(migration).not.toMatch(/'learner_user_id'/);
    expect(migration).not.toMatch(/grant\s+select\s+on\s+quizbox_league\./i);
  });

  it("has a rollback for the flag, helper and public readers", () => {
    for (const name of ["league_school_dashboard_v1", "league_school_dashboard_periods", "league_school_dashboard_for", "require_school_dashboard_on"]) expect(rollback).toContain(name);
  });
});
