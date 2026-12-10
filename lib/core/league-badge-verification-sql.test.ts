import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { read } from "./interschool-fixture";
import { ADMIN, AMA, base, CHAIN, CLOSED, GH, GUARDIAN, KOFI, SPONSOR, STRANGER, UNCONSENTED } from "./league-chain-fixture";

// Sharing and checking a badge credential: the real registry and integrity migrations and the new one on isolated PostgreSQL with STAND-IN public tables.
// Nothing here has been run on Preview or Production.
const BEFORE = ["20261213010000_league_badge_qualify_fix", "20261212010000_league_integrity"].map((n) => `supabase/migrations/${n}.sql`);
const MIGRATION = "supabase/migrations/20261217010000_league_badge_verification.sql";
const ROLLBACK = "supabase/rollback/league_badge_verification.sql";
const FLAG = "flags.league_badge_verification_v1";

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const share = (user: string | null, award: string, on = true) => call<any>(user, "select public.league_badge_share($1,$2)", [award, on]);
const check = (code: string, user: string | null = null) => call<any>(user, "select public.league_badge_verify($1)", [code]);
const sharing = (user: string, learner = AMA) => call<any>(user, "select public.league_badge_sharing($1)", [learner]);

let award: { id: string; credential_id: string };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of [...CHAIN, ...BEFORE, MIGRATION, MIGRATION]) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%' and key <> $1", [FLAG]);
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100)", [CLOSED, GH]);
  award = await call(ADMIN, "select public.league_badge_issue($1,'CLASS_BRONZE',2,20,'FINALIZED','run-1',$2,'B7','Mastery',$3)", [AMA, GH, CLOSED]);
}, 120_000);
afterAll(async () => { await db.close(); });

describe("badge sharing and checking", () => {
  it("ships off for everyone", async () => {
    await expect(check(award.credential_id)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(share(AMA, award.id)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(sharing(AMA)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await q("update public.platform_settings set value='true'::jsonb where key=$1", [FLAG]);
  });

  it("finds nothing until sharing is turned on, and then tells nothing about the learner", async () => {
    expect(await check(award.credential_id)).toEqual({ found: false });
    await share(AMA, award.id);
    const shown = await check(` ${award.credential_id.toLowerCase()} `);
    expect(shown).toMatchObject({ found: true, status: "VALID", badge: "Bronze Q-Badge", rank: 2, group_size: 20, academic_year: "2025/2026", term: 1, market: "Ghana" });
    expect(Object.keys(shown).sort()).toEqual(["academic_year", "awarded_on", "badge", "credential_id", "found", "group_size", "market", "material", "rank", "status", "term"]);
    for (const secret of [AMA, "Learner1", "Mensah", "School A"]) expect(JSON.stringify(shown)).not.toContain(secret);
    expect(await check("QB-00000000000000000000")).toEqual({ found: false });
  });

  it("needs a guardian for a minor, and lets the learner or guardian turn it off", async () => {
    await share(AMA, award.id, false);
    expect(await check(award.credential_id)).toEqual({ found: false });
    await q("update public.student_profiles set is_minor = true where user_id=$1", [AMA]);
    await expect(share(AMA, award.id)).rejects.toThrow(/LG_BADGE_SHARE_NEEDS_GUARDIAN/);
    expect(await sharing(AMA)).toMatchObject({ may_share: false });
    expect(await sharing(GUARDIAN)).toMatchObject({ may_share: true, awards: [{ credential_id: award.credential_id, shared: false }] });
    await share(GUARDIAN, award.id);
    expect(await check(award.credential_id)).toMatchObject({ found: true });
    await share(AMA, award.id, false);
    expect(await check(award.credential_id)).toEqual({ found: false });
    await share(GUARDIAN, award.id);
    expect((await q<any>("select count(*)::int n from quizbox_league.badge_share_events"))[0].n).toBe(5);
  });

  it("refuses everyone else, without saying whether the award exists", async () => {
    for (const user of [STRANGER, KOFI, SPONSOR, UNCONSENTED]) {
      await expect(share(user, award.id, false)).rejects.toThrow(/LG_BADGE_NOT_FOUND/);
      await expect(sharing(user)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    }
    await expect(share(null, award.id)).rejects.toThrow(/permission denied/);
    await expect(call(AMA, "select shared from quizbox_league.badge_share_events limit 1")).rejects.toThrow(/permission denied/);
  });

  it("says when a badge is revoked, and goes quiet when consent is withdrawn or the learner erased", async () => {
    await call(ADMIN, "select public.league_badge_revoke($1,'issued in error for the test')", [award.id]);
    expect(await check(award.credential_id)).toMatchObject({ found: true, status: "REVOKED" });
    await share(GUARDIAN, award.id, false);
    await expect(share(GUARDIAN, award.id)).rejects.toThrow(/LG_BADGE_NOT_SHAREABLE/);
    await q("insert into quizbox_league.badge_share_events(award_id, shared, actor_user_id) values ($1,true,$2)", [award.id, GUARDIAN]);
    await q("insert into public.learner_consent(user_id,status) values ($1,'withdrawn')", [AMA]);
    expect(await check(award.credential_id)).toEqual({ found: false });
    await q("delete from public.learner_consent where user_id=$1", [AMA]);
    await q("update public.student_profiles set erased_at = now() where user_id=$1", [AMA]);
    expect(await check(award.credential_id)).toEqual({ found: false });
  });

  it("rolls back", async () => {
    await db.exec(read(ROLLBACK));
    await expect(check(award.credential_id)).rejects.toThrow(/does not exist/);
    await db.exec(read(MIGRATION));
  });
});
