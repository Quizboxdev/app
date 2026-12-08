import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208070000_challenge_admin_overview_table.sql", "utf8");
const rollback = readFileSync("supabase/rollback/challenge_admin_overview_table.sql", "utf8");

describe("challenge admin overview table contract", () => {
  it("keeps the overview administrator-only and returns table fields", () => {
    expect(migration).toContain("public.qb_challenge_admin()");
    for (const field of ["availability", "created_by", "started_at", "players"]) expect(migration).toContain(field);
    expect(migration).toContain("public.qb_challenge_live(c)");
    expect(migration).toContain("left join public.profiles p on p.id = c.owner_id");
  });

  it("restores the previous response shape on rollback", () => {
    expect(rollback).toContain("public.challenge_admin_overview()");
    expect(rollback).not.toContain("created_by");
    expect(rollback).not.toContain("availability");
  });
});
