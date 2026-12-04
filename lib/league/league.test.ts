import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { backfillSummary, BASIS_LABELS, DISAGREEMENT_LABELS, FLAG_LABELS, LEAGUE_MESSAGES, leagueMessage, SKIP_REASONS, type BackfillPreview } from "./text";

const sql = (f: string) => readFileSync(f, "utf8");
const FOUNDATION = sql("supabase/migrations/20261204100000_league_hierarchy_foundation.sql");
const BACKFILL = sql("supabase/migrations/20261204110000_league_enrolment_backfill.sql");
const ROSTER = sql("supabase/migrations/20261204130000_league_school_roster.sql");
const literals = (text: string, re: RegExp) => [...new Set([...text.matchAll(re)].map((m) => m[1]))];

describe("plain words", () => {
  it("turns every code an administrator can reach on the setup screen into a sentence", () => {
    for (const code of ["QB_FEATURE_DISABLED", "LG_NOT_AUTHORISED", "LG_MARKET_FORBIDDEN", "LG_MARKET_NOT_FOUND", "LG_NAME_REQUIRED", "LG_REGION_NOT_FOUND", "LG_DISTRICT_NOT_IN_REGION", "LG_CONFIRMATION_REQUIRED", "LG_LIMIT_INVALID", "LG_PERIOD_OVERLAP"]) {
      expect(LEAGUE_MESSAGES[code], code).toBeTruthy();
      expect(FOUNDATION + BACKFILL, code).toContain(code === "QB_FEATURE_DISABLED" ? "QB_FEATURE_DISABLED" : code);   // no message for a code the database never raises
      expect(leagueMessage(`ERROR: ${code}`)).toBe(LEAGUE_MESSAGES[code]);
    }
  });
  it("explains the database errors a typo can cause, and never shows raw database text", () => {
    expect(leagueMessage('duplicate key value violates unique constraint "regions_market_id_key_key"')).toMatch(/already exists/);
    expect(leagueMessage('new row for relation "academic_periods" violates check constraint "academic_periods_academic_year_check"')).toMatch(/2026\/2027/);
    expect(leagueMessage('new row violates check constraint "academic_periods_check"')).not.toMatch(/constraint/);
    expect(leagueMessage("permission denied for function league_regions")).toBe("You are not allowed to do that.");
    const odd = leagueMessage("relation \"quizbox_league.regions\" does not exist");
    expect(odd).toBe("That did not work. Please try again.");
  });
});

const between = (text: string, from: string, to: string) => { const i = text.indexOf(from); const j = text.indexOf(to, i); if (i < 0 || j < 0) throw new Error(`block not found: ${from}`); return text.slice(i, j); };
describe("the screens know every value the database can produce", () => {
  it("has a label and advice for every reason a learner can be left out", () => {
    const reasons = literals(between(BACKFILL, "case when fin.lvl is null", "from fin"), /then '([A-Z_]+)'/g);
    expect(reasons.sort()).toEqual(["LEVEL_UNKNOWN", "MARKET_CONFLICT", "MARKET_UNKNOWN"]);
    for (const r of reasons) { expect(SKIP_REASONS[r].label).toBeTruthy(); expect(SKIP_REASONS[r].help).toBeTruthy(); }
    expect(Object.keys(SKIP_REASONS).sort()).toEqual(reasons.sort());
  });
  it("has a label for every note, start-date basis and disagreement", () => {
    const notes = literals(between(BACKFILL, "array_remove(array[", "], null)"), /then '([A-Z_]+)'/g);
    expect(notes.length).toBe(5);
    for (const f of notes) expect(FLAG_LABELS[f], f).toBeTruthy();
    expect(Object.keys(FLAG_LABELS).sort()).toEqual(notes.sort());
    const bases = literals(between(BACKFILL, "case when fin.promo_on is not null", "end,"), /then '([A-Z_]+)'/g);
    expect(bases.sort()).toEqual(["CLASS_JOIN", "LEVEL_HISTORY"]);
    for (const b of [...bases, "PROFILE_CREATED"]) expect(BASIS_LABELS[b], b).toBeTruthy();
    expect(BACKFILL).toContain("else 'PROFILE_CREATED'");
    const kinds = literals(between(BACKFILL, "), k as (", "select jsonb_build_object("), /'([a-z]+_[a-z]+)'/g);
    expect(kinds.sort()).toEqual(["level_differs", "profile_inactive", "school_differs"]);
    for (const k of kinds) expect(DISAGREEMENT_LABELS[k], k).toBeTruthy();
  });
});

describe("what the administrator reads before confirming", () => {
  const base: BackfillPreview = { already_enrolled: 10, not_yet_enrolled: 7, would_create: 5, skipped: { LEVEL_UNKNOWN: 2 }, by_start_basis: { CLASS_JOIN: 5 }, by_flag: {}, with_school: 3, with_class: 2 };
  it("says how many will be created, how many have no school, and how many are left out", () => {
    expect(backfillSummary(base)).toBe("5 learners will get an enrolment marked “reconstructed”, 2 of them with no school. 2 will be left out and listed below.");
    expect(backfillSummary({ ...base, would_create: 1, with_school: 1, skipped: {} })).toBe("1 learner will get an enrolment marked “reconstructed”.");
  });
  it("says so plainly when there is nothing to do", () => {
    expect(backfillSummary({ ...base, would_create: 0, skipped: {} })).toBe("Nothing to create. Every active student already has an enrolment.");
    expect(backfillSummary({ ...base, would_create: 0, skipped: { MARKET_UNKNOWN: 1 } })).toBe("Nothing to create. 1 learner cannot be placed without guessing.");
  });
});

// The browser must send exactly the argument names the database functions declare.
const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
let reply: { data: unknown; error: { message: string } | null } = { data: [], error: null };
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({ rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return reply; } }) }));
import * as api from "@/lib/api/league";

const signature = (fn: string) => {
  const m = new RegExp(String.raw`function public\.${fn}\(([^)]*)\)`).exec(FOUNDATION + BACKFILL + ROSTER);
  if (!m) throw new Error(`${fn} is not defined by the migrations`);
  return m[1].split(",").filter((p) => p.trim()).map((p) => ({ name: p.trim().split(/\s+/)[0], hasDefault: /\bdefault\b/i.test(p) }));
};

describe("browser calls match the database functions", () => {
  beforeEach(() => { calls.length = 0; reply = { data: [], error: null }; });
  const cases: Array<[string, () => Promise<unknown>]> = [
    ["league_regions", () => api.regions("m")], ["league_region_create", () => api.createRegion("m", "Ashanti")], ["league_district_create", () => api.createDistrict("r", "Kumasi")],
    ["league_geo_preview", () => api.geoPreview("m")], ["league_geo_apply", () => api.geoApply("m")], ["league_periods", () => api.periods("m")],
    ["league_period_create", () => api.createPeriod("m", "2026/2027", 1, "2026-09-01", "2026-12-15")], ["league_backfill_preview", () => api.backfillPreview("m")],
    ["league_backfill_apply", () => api.backfillApply("m")], ["league_reconcile_report", () => api.reconcileReport("m")],
    ["league_my_schools", () => api.mySchools()], ["league_school_roster", () => api.schoolRoster("s")],
    ["league_enrol", () => api.enrol({ learner: "l", school: "s", level: "B7" })], ["league_promote", () => api.promote({ learner: "l", toLevel: "B8" })],
    ["league_transfer", () => api.transfer({ learner: "l", school: "s" })], ["league_end_enrolment", () => api.endEnrolment("l", "WITHDRAWN")],
  ];
  for (const [fn, call] of cases) {
    it(`${fn}: sends only declared arguments and every required one`, async () => {
      await call();
      expect(calls).toHaveLength(1);
      expect(calls[0].fn).toBe(fn);
      const declared = signature(fn);
      for (const key of Object.keys(calls[0].args)) expect(declared.map((d) => d.name), key).toContain(key);
      for (const d of declared.filter((x) => !x.hasDefault)) expect(Object.keys(calls[0].args), d.name).toContain(d.name);
    });
  }
  it("always confirms an apply, and asks for a batch of 500 by default", async () => {
    await api.geoApply("m"); await api.backfillApply("m");
    expect(calls[0].args).toEqual({ p_market: "m", p_confirm: true });
    expect(calls[1].args).toEqual({ p_market: "m", p_confirm: true, p_limit: 500 });
  });
  it("sends an empty class, section and date as nothing, and asks for one page of 200 learners at a time", async () => {
    await api.enrol({ learner: "l", school: "s", level: "B7", classId: "", section: "  ", from: "" });
    await api.schoolRoster("s", 400);
    await api.endEnrolment("l", "CORRECTION", "2026-12-01");
    expect(calls[0].args).toEqual({ p_learner: "l", p_institution: "s", p_class: null, p_level: "B7", p_section: null, p_from: null });
    expect(calls[1].args).toEqual({ p_institution: "s", p_limit: 200, p_offset: 400 });
    expect(calls[2].args).toEqual({ p_learner: "l", p_reason: "CORRECTION", p_on: "2026-12-01" });
  });
  it("never lets school staff set how an enrolment is proven (only the database may, for administrators)", async () => {
    await api.enrol({ learner: "l", school: "s", level: "B7" });
    expect(Object.keys(calls[0].args)).not.toContain("p_verification");
    expect(Object.keys(calls[0].args)).not.toContain("p_market");
  });
  it("turns a database error into a plain sentence with its code, and a network failure into the usual message", async () => {
    reply = { data: null, error: { message: "LG_PERIOD_OVERLAP" } };
    await expect(api.createPeriod("m", "2026/2027", 1, "2026-09-01", "2026-12-15")).rejects.toMatchObject({ code: "LG_PERIOD_OVERLAP", message: LEAGUE_MESSAGES.LG_PERIOD_OVERLAP });
    reply = { data: null, error: { message: "QB_FEATURE_DISABLED" } };
    await expect(api.regions("m")).rejects.toMatchObject({ code: "QB_FEATURE_DISABLED" });
    reply = { data: null, error: { message: "Failed to fetch" } };
    await expect(api.regions("m")).rejects.toMatchObject({ code: "NETWORK" });
  });
});

describe("every error the database raises for these screens has a sentence", () => {
  it("covers each LG_ code in the three migrations, so a person is never shown a code", () => {
    const raised = literals(FOUNDATION + BACKFILL + ROSTER, /'(LG_[A-Z_]+)'/g);
    expect(raised.length).toBeGreaterThan(20);
    for (const code of raised) expect(LEAGUE_MESSAGES[code], code).toBeTruthy();
  });
  it("says what to do when a learner already has a current enrolment, instead of calling it a duplicate", () => {
    expect(leagueMessage('duplicate key value violates unique constraint "learner_enrolments_one_current"')).toMatch(/Promote, transfer or end/);
  });
});
