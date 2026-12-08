import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208010000_league_badge_design.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_badge_design.sql", "utf8");

describe("Q-Badge design migration contract", () => {
  it("seeds one default-off global flag and no learner-facing tables", () => {
    expect(migration).toContain("flags.league_badge_design_v1");
    expect(migration).toContain("'false'");
    expect(migration).toContain("scope_type = 'global'");
    expect(migration).not.toMatch(/create\s+(table|function)/i);
  });

  it("has a focused rollback for the seeded flag", () => {
    expect(rollback).toContain("delete from public.platform_settings");
    expect(rollback).toContain("flags.league_badge_design_v1");
    expect(rollback).not.toMatch(/drop\s+table/i);
  });
});
