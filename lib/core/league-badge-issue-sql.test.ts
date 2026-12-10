import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { ADMIN, AMA, base, CHAIN, GH, GUARDIAN, KOFI } from "./league-chain-fixture";

// Badge issuing, run for real. The registry migration was only checked as text, so a name clash that stopped every issue went unnoticed. Here the League migrations
// are applied unchanged on isolated PostgreSQL (stand-in public tables), the failure is shown, then the fix is applied. Nothing here has been run on Preview or Production.
const FIX = "supabase/migrations/20261213010000_league_badge_qualify_fix.sql";
const ROLLBACK = "supabase/rollback/league_badge_qualify_fix.sql";
const SIGNATURE = "public.league_badge_qualify_preview(text,integer,integer,text,text)";

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const preview = (scope: string, rank: number | null, cohort = 20, ranking = "FINALIZED", user = ADMIN) =>
  call<any>(user, "select public.league_badge_qualify_preview($1,$2,$3,$4)", [scope, rank, cohort, ranking]);
const issue = (learner: string, rank = 2, ref = "snapshot-1", cohort = 20, user = ADMIN) =>
  call<any>(user, "select public.league_badge_issue($1,'CLASS_BRONZE',$2,$3,'FINALIZED',$4,$5,'B7','Mathematics')", [learner, rank, cohort, ref, GH]);
const awards = async () => Number((await q<any>("select count(*)::int n from quizbox_league.badge_awards"))[0].n);
const grants = () => q<any>(
  `select has_function_privilege('anon',$1,'execute') as anon, has_function_privilege('authenticated',$1,'execute') as authenticated, p.prosecdef, p.proconfig, p.provolatile
     from pg_proc p where p.oid = to_regprocedure($1)`, [SIGNATURE]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of CHAIN) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%'");
}, 120_000);
afterAll(async () => { await db.close(); });

describe("badge issuing", () => {
  let before: any;
  it("fails before the fix, with nothing written", async () => {
    before = (await grants())[0];
    await expect(preview("CLASS", 2)).rejects.toThrow(/column reference "scope" is ambiguous/);
    await expect(issue(AMA)).rejects.toThrow(/column reference "scope" is ambiguous/);
    expect(await awards()).toBe(0);
  });

  it("keeps the function's permissions and security, and can be applied twice", async () => {
    await db.exec(read(FIX));
    await db.exec(read(FIX));
    expect((await grants())[0]).toEqual(before);
    expect(before).toMatchObject({ anon: false, authenticated: true, prosecdef: true, provolatile: "s" });
  });

  it("answers for every scope and rank band", async () => {
    for (const [scope, key] of [["CLASS", "CLASS_BRONZE"], ["SCHOOL", "SCHOOL_SILVER"], ["REGION", "REGION_GOLD"], ["NATIONAL_SUBJECT", "NATIONAL_SUBJECT_GOLD"], ["NATIONAL_OVERALL", "NATIONAL_OVERALL_DIAMOND"]]) {
      expect(await preview(scope.toLowerCase(), 1)).toMatchObject({ eligible: true, scope, definition_key: key, state: "CHAMPIONSHIP", championship_stars: 3 });
    }
    expect(await preview("CLASS", 4)).toMatchObject({ state: "ELITE", championship_stars: 0 });
    expect(await preview("CLASS", 11)).toMatchObject({ state: "QUALIFYING", rank_colours: ["RED", "YELLOW", "GREEN"] });
    expect(await preview("CLASS", 21)).toMatchObject({ rank_colours: ["RED", "YELLOW"] });
    expect(await preview("CLASS", 40)).toMatchObject({ rank_colours: ["RED"] });
    expect(await preview("CLASS", 41)).toMatchObject({ eligible: false, reason: "RANK_OUTSIDE_AWARD_BAND" });
    expect(await preview("CLASS", null)).toMatchObject({ eligible: false, reason: "RANK_MISSING" });
    expect(await preview("CLASS", 2, 9)).toMatchObject({ eligible: false, reason: "COHORT_TOO_SMALL" });
    expect(await preview("CLASS", 2, 20, "PROVISIONAL")).toMatchObject({ eligible: false, reason: "RANKING_NOT_FINALIZED" });
    await expect(preview("PLANET", 1)).rejects.toThrow(/LG_BADGE_SCOPE_UNKNOWN/);
  });

  it("issues a badge once, records it, and can revoke it", async () => {
    const first = await issue(AMA);
    expect(first).toMatchObject({ definition_key: "CLASS_BRONZE", recipient_user_id: AMA, verification_status: "FINALIZED", idempotent: false, rank: 2, material: "BRONZE", championship_stars: 2 });
    expect(first.credential_id).toMatch(/^QB-[A-Z0-9]{20}$/);
    expect(await issue(AMA)).toMatchObject({ id: first.id, idempotent: true });
    expect(await awards()).toBe(1);
    expect(await q("select event_type from quizbox_league.badge_award_events where award_id=$1", [first.id])).toEqual([{ event_type: "ISSUED" }]);
    expect(await q("select action from public.audit_logs where entity_id=$1", [first.id])).toEqual([{ action: "league.badge_issued" }]);
    expect(await call(ADMIN, "select public.league_badge_revoke($1,'issued to test the registry')", [first.id])).toMatchObject({ verification_status: "REVOKED" });
  });

  it("still refuses what it should", async () => {
    await expect(issue(KOFI, 41, "snapshot-2")).rejects.toThrow(/LG_BADGE_INELIGIBLE/);
    await expect(issue(KOFI, 2, "snapshot-2", 9)).rejects.toThrow(/LG_BADGE_INELIGIBLE/);
    await expect(issue(KOFI, 2, "snapshot-2", 20, GUARDIAN)).rejects.toThrow();
    await expect(preview("CLASS", 2, 20, "FINALIZED", id(24))).rejects.toThrow();
    await q("update public.platform_settings set value='false'::jsonb where key='flags.league_badge_issuance'");
    await expect(issue(KOFI, 2, "snapshot-2")).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await q("update public.platform_settings set value='true'::jsonb where key='flags.league_badge_issuance'");
    expect(await awards()).toBe(1);
  });

  it("rolls back to the earlier function and forward again", async () => {
    await db.exec(read(ROLLBACK));
    await expect(preview("CLASS", 2)).rejects.toThrow(/ambiguous/);
    expect((await grants())[0]).toEqual(before);
    await db.exec(read(FIX));
    expect(await preview("CLASS", 2)).toMatchObject({ eligible: true });
  });
});
