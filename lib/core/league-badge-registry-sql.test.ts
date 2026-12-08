import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208020000_league_badge_registry.sql", "utf8");
const rollback = readFileSync("supabase/rollback/league_badge_registry.sql", "utf8");

describe("badge registry migration contract", () => {
  it("is private, default-off, append-only for events, and seeds the four materials", () => {
    expect(migration).toContain("flags.league_badge_issuance");
    expect(migration).toContain("create table if not exists quizbox_league.badge_definitions");
    expect(migration).toContain("create table if not exists quizbox_league.badge_awards");
    expect(migration).toContain("create table if not exists quizbox_league.badge_award_events");
    expect(migration).toContain("CLASS_BRONZE");
    expect(migration).toContain("SCHOOL_SILVER");
    expect(migration).toContain("NATIONAL_OVERALL_DIAMOND");
    expect(migration).toContain("LG_BADGE_EVENT_IMMUTABLE");
    expect(migration).toContain("unique (recipient_user_id, definition_id, ranking_snapshot_ref)");
    expect(migration).toContain("grant execute on function public.league_badge_qualify_preview");
    expect(migration).not.toMatch(/grant\s+select\s+on\s+quizbox_league\./i);
  });

  it("requires finalized ranking and cohort checks before issue, with explicit revoke", () => {
    expect(migration).toContain("RANKING_NOT_FINALIZED");
    expect(migration).toContain("COHORT_TOO_SMALL");
    expect(migration).toContain("elsif p_rank >= 31");
    expect(migration).toContain("[\"RED\", \"YELLOW\"]");
    expect(migration).toContain("[\"RED\", \"YELLOW\", \"GREEN\"]");
    expect(migration).toContain("LG_BADGE_INELIGIBLE");
    expect(migration).toContain("league_badge_revoke");
    expect(migration).toContain("league.badge_issued");
    expect(migration).toContain("league.badge_revoked");
  });

  it("has a rollback for every registry object and the flag", () => {
    for (const name of ["badge_award_events", "badge_awards", "badge_definitions", "league_badge_issuance"]) expect(rollback).toContain(name);
  });
});
