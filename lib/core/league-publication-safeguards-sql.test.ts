import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { read } from "./interschool-fixture";
import { ADMIN, ADMIN2, base, CHAIN, CLOSED, GH, GUARDIAN, L, POLICY, SCHOOL, VERSION } from "./league-chain-fixture";

// Safeguards for published boards (risk R-41): the real publication migration and the new one on isolated PostgreSQL with STAND-IN public tables.
// Nothing here has been run on Preview or Production.
const MIGRATION = "supabase/migrations/20261215010000_league_publication_safeguards.sql";
const ROLLBACK = "supabase/rollback/league_publication_safeguards.sql";

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const board = () => call<any>(null, "select public.league_public_leaderboard($1,'B7','MASTERY')", [GH]);
const names = async () => ((await board()).rows as any[]).map((r) => r.display_name);
const publish = async () => {
  const s = (await call<any>(ADMIN, "select public.league_publication_prepare($1,$2,'B7','MASTERY')", [VERSION, CLOSED])).snapshot_id as string;
  await call(ADMIN, "select public.league_publication_approve($1)", [s]);
  await call(ADMIN, "select public.league_publication_publish($1)", [s]);
  return s;
};
const retire = (s: string, reason = "a parent asked us to remove it", user: string | null = ADMIN) => call<any>(user, "select public.league_publication_retire($1,$2)", [s, reason]);

let first = "";

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of CHAIN) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%'");
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100)", [CLOSED, GH]);
  await q("insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ($1,$2,'pol','Policy',$3)", [POLICY, GH, ADMIN]);
  await q("insert into quizbox_league.scoring_policy_versions(id, policy_id, version_no, status, parameters, effective_from, content_hash, drafted_by, contributors, decided_by, decided_at) values ($1,$2,1,'APPROVED','{}',current_date - 300,'hash',$3::uuid,array[$3::uuid],$4,now())", [VERSION, POLICY, ADMIN, ADMIN2]);
  for (let n = 1; n <= 11; n++) {
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7',current_date - 300,'VERIFIED','SCHOOL_STAFF')", [L(n), GH, SCHOOL]);
    await q(`insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, revision_no, status, value, document, input_fingerprint)
             values ($1,'hash','QMI',$2,$3,$4,1,'OFFICIAL',$5,'{}','fp')`, [VERSION, GH, L(n), CLOSED, 90 - n]);
  }
  first = await publish();
}, 120_000);
afterAll(async () => { await db.close(); });

describe("publication safeguards", () => {
  it("showed full names and kept a withdrawn learner listed before the migration", async () => {
    expect((await names())[0]).toBe("Learner1 Mensah");
    await q("insert into public.learner_consent(user_id,status) values ($1,'withdrawn')", [L(2)]);
    expect(await names()).toContain("Learner2 Mensah");
  });

  it("shortens every name, including boards already stored, and applies twice", async () => {
    await db.exec(read(MIGRATION));
    await db.exec(read(MIGRATION));
    expect((await names())[0]).toBe("Learner1 M.");
    expect((await names()).every((n) => /^Learner\d+ M\.$/.test(n))).toBe(true);
    for (const [given, shown] of [["Ama", "Ama"], ["  Kofi   Yaw Boateng ", "Kofi B."], ["Ama M.", "Ama M."], ["", "Learner"]]) {
      expect(await q("select quizbox_league.public_name($1) as n", [given])).toEqual([{ n: shown }]);
    }
  });

  it("stops showing anyone who withdrew, was erased, or is a minor without consent, without renumbering the rest", async () => {
    expect(await names()).not.toContain("Learner2 M.");
    await q("update public.student_profiles set erased_at = now() where user_id=$1", [L(3)]);
    await q("update public.student_profiles set is_minor = true where user_id=$1", [L(4)]);
    const rows = (await board()).rows as any[];
    expect(rows.map((r) => r.rank).slice(0, 3)).toEqual([1, 5, 6]);
    expect(await call(L(2), "select public.league_public_my_rank($1,'B7','MASTERY')", [GH])).toEqual({ visible: false, published: true });
    expect(await call(L(5), "select public.league_public_my_rank($1,'B7','MASTERY')", [GH])).toMatchObject({ visible: true, rank: 5, display_name: "Learner5 M." });
    await q("insert into public.learner_consent(user_id,status) values ($1,'granted')", [L(4)]);
    expect(await names()).toContain("Learner4 M.");
  });

  it("lets only an administrator take a board down, with a reason, and records it", async () => {
    await expect(retire(first, "short")).rejects.toThrow(/LG_PUBLIC_REASON_REQUIRED/);
    await expect(retire(first, "a long enough reason", GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    await expect(retire(first, "a long enough reason", null)).rejects.toThrow(/permission denied/);
    expect(await retire(first)).toMatchObject({ status: "RETIRED", idempotent: false });
    expect(await retire(first)).toMatchObject({ idempotent: true });
    expect(await board()).toMatchObject({ published: false, rows: [] });
    expect(await q("select action, details->>'was' as was from public.audit_logs where entity_id=$1 and action='league.publication_retired'", [first])).toEqual([{ action: "league.publication_retired", was: "PUBLISHED" }]);
  });

  it("is still off with the switch off, and rolls back", async () => {
    await q("update public.platform_settings set value='false'::jsonb where key='flags.league_public_leaderboard_v1'");
    await expect(board()).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(retire(first)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await q("update public.platform_settings set value='true'::jsonb where key='flags.league_public_leaderboard_v1'");
    await db.exec(read(ROLLBACK));
    await expect(retire(first)).rejects.toThrow(/does not exist/);
    expect(await board()).toMatchObject({ published: false });
    await db.exec(read(MIGRATION));
  });
});
