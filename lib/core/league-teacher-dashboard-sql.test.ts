import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208060000_league_teacher_dashboard.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_teacher_dashboard.sql", "utf8");

describe("Academic League teacher class dashboard contract", () => {
  it("is default-off and keeps the school dashboard dependency chain", () => {
    expect(migration).toContain("flags.league_teacher_dashboard_v1");
    expect(migration).toContain("quizbox_league.require_school_dashboard_on");
    expect(migration).toContain("quizbox_core.flag('flags.league_teacher_dashboard_v1')");
  });

  it("lists only assigned active classes and delegates aggregates to the existing reader", () => {
    expect(migration).toContain("public.league_teacher_classes");
    expect(migration).toContain("c.teacher_user_id = auth.uid()");
    expect(migration).toContain("lower(c.status::text) = 'active'");
    expect(migration).toContain("public.league_school_dashboard_for(institution, p_period, p_class, null)");
    expect(migration).toContain("LG_CLASS_NOT_FOUND");
    expect(migration).not.toMatch(/'learner_user_id'/);
  });

  it("has a rollback for the flag, helper and public readers", () => {
    for (const name of ["league_teacher_dashboard_v1", "league_teacher_classes", "league_teacher_dashboard_for", "require_teacher_dashboard_on"]) {
      expect(rollback).toContain(name);
    }
  });
});
