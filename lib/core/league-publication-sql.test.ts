import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208030000_league_publication_foundation.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_publication_foundation.sql", "utf8");

describe("public leaderboard publication contract", () => {
  it("is default-off, snapshot based, private at rest and consent filtered", () => {
    expect(migration).toContain("flags.league_public_leaderboard_v1");
    expect(migration).toContain("create table if not exists quizbox_league.public_leaderboard_snapshots");
    expect(migration).toContain("create table if not exists quizbox_league.public_leaderboard_rows");
    expect(migration).toContain("coalesce(lc.status, 'not_required') = 'granted'");
    expect(migration).toContain("where r.rank <= 40");
    expect(migration).toContain("revoke all on quizbox_league.public_leaderboard_snapshots, quizbox_league.public_leaderboard_rows");
    expect(migration).not.toMatch(/grant\s+select\s+on\s+quizbox_league\./i);
  });

  it("keeps approval and publication explicit and never returns learner ids", () => {
    expect(migration).toContain("league_publication_prepare");
    expect(migration).toContain("league_publication_approve");
    expect(migration).toContain("league_publication_publish");
    expect(migration).toContain("LG_PUBLIC_COHORT_TOO_SMALL");
    expect(migration).toContain("'display_name', r.display_name");
    expect(migration).not.toContain("'learner_user_id', r.learner_user_id");
  });

  it("has a rollback for every publication object and its flag", () => {
    for (const name of ["public_leaderboard_rows", "public_leaderboard_snapshots", "league_publication_prepare", "league_public_leaderboard_v1"]) expect(rollback).toContain(name);
  });
});
