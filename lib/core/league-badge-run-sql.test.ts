import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { ADMIN, ADMIN2, AMA, base, CHAIN, CLOSED, GH, GUARDIAN, KOFI, L, OPEN_TERM, POLICY, SCHOOL, VERSION } from "./league-chain-fixture";

// Issuing badges from stored results: the real League migrations, the qualification fix, integrity (for holds) and the issuing migration on isolated PostgreSQL.
// public.* tables are STAND-INS; the policy, learners and results are written straight into the tables. Nothing here has been run on Preview or Production.
const BEFORE = ["20261213010000_league_badge_qualify_fix", "20261212010000_league_integrity"].map((n) => `supabase/migrations/${n}.sql`);
const MIGRATION = "supabase/migrations/20261214010000_league_badge_issue_run.sql";
const ROLLBACK = "supabase/rollback/league_badge_issue_run.sql";
const FLAG = "flags.league_badge_issuing_v1";
const CLASS_A = id(301), REGION = id(701);

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const flag = (key: string, on: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(on)]);
const preview = (scope: string, group: string | null, user: string | null = ADMIN, period = CLOSED) =>
  call<any>(user, "select public.league_badge_run_preview($1,$2,'QMI','B7',$3,$4)", [VERSION, period, scope, group]);
const issue = (scope: string, group: string | null, print: string, user = ADMIN) =>
  call<any>(user, "select public.league_badge_run_issue($1,$2,'QMI','B7',$3,$4,$5)", [VERSION, CLOSED, scope, group, print]);
const addResult = (learner: string, revision: number, value: number, status = "OFFICIAL", period = CLOSED) => q(
  `insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, revision_no, status, value, document, input_fingerprint, reason)
   values ($1,'hash','QMI',$2,$3,$4,$5,$6,$7,'{}','fp',$8)`, [VERSION, GH, learner, period, revision, status, value, revision > 1 ? "corrected answer key" : null]);
const awards = async () => Number((await q<any>("select count(*)::int n from quizbox_league.badge_awards"))[0].n);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of [...CHAIN, ...BEFORE, MIGRATION, MIGRATION]) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%' and key <> $1", [FLAG]);
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100), ($3,$2,'2026/2027',1,current_date - 30,current_date + 60)", [CLOSED, GH, OPEN_TERM]);
  await q("insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ($1,$2,'pol','Policy',$3)", [POLICY, GH, ADMIN]);
  await q("insert into quizbox_league.scoring_policy_versions(id, policy_id, version_no, status, parameters, effective_from, content_hash, drafted_by, contributors, decided_by, decided_at) values ($1,$2,1,'APPROVED','{}',current_date - 300,'hash',$3::uuid,array[$3::uuid],$4,now())", [VERSION, POLICY, ADMIN, ADMIN2]);
  await q("insert into public.classes(id, institution_id, grade_code) values ($1,$2,'B7')", [CLASS_A, SCHOOL]);
  await q("insert into quizbox_league.regions(id, market_id, key, name) values ($1,$2,'test-region','Test Region') on conflict do nothing", [REGION, GH]);
  await q(`insert into quizbox_league.institution_geo(institution_id, market_id, region_id, source) values ($1,$2,$3,'ADMIN')
           on conflict (institution_id) do update set region_id = excluded.region_id`, [SCHOOL, GH, REGION]);
  for (let n = 1; n <= 11; n++) {
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, valid_from, verification, source) values ($1,$2,$3,$4,'B7',current_date - 300,'VERIFIED','SCHOOL_STAFF')", [L(n), GH, SCHOOL, CLASS_A]);
    await addResult(L(n), 1, 90 - n);
  }
  await addResult(AMA, 1, 55, "OFFICIAL", OPEN_TERM);
}, 120_000);
afterAll(async () => { await db.close(); });

describe("ships off", () => {
  it("is seeded false and every function refuses, while the registry keeps working", async () => {
    expect((await q<any>("select value from public.platform_settings where key=$1", [FLAG]))[0].value).toBe(false);
    for (const sql of ["select public.league_badge_run_options()", `select public.league_badge_run_groups('${VERSION}','${CLOSED}','QMI','B7','CLASS')`,
      `select public.league_badge_run_preview('${VERSION}','${CLOSED}','QMI','B7','CLASS','${CLASS_A}')`, `select public.league_badge_run_issue('${VERSION}','${CLOSED}','QMI','B7','CLASS','${CLASS_A}','x')`]) {
      await expect(call(ADMIN, sql)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    }
    expect(await call(ADMIN, "select public.league_badge_awards_read()")).toEqual([]);
    await flag(FLAG, true);
  });

  it("is for administrators only, and needs the registry switches", async () => {
    await expect(preview("CLASS", CLASS_A, GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    await expect(preview("CLASS", CLASS_A, null)).rejects.toThrow(/permission denied/);
    await expect(call(ADMIN, "select quizbox_league.badge_run($1,$2,'QMI','B7','CLASS',$3)", [VERSION, CLOSED, CLASS_A])).rejects.toThrow(/permission denied/);
    await flag("flags.league_badge_issuance", false);
    await expect(preview("CLASS", CLASS_A)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await flag("flags.league_badge_issuance", true);
  });
});

describe("what a run is", () => {
  it("offers only finished terms with official results, and the groups in them", async () => {
    const options = await call<any[]>(ADMIN, "select public.league_badge_run_options()");
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ period_id: CLOSED, version_id: VERSION, index: "QMI", level_code: "B7", market: "Ghana", policy: "Policy", version_no: 1 });
    const groups = (scope: string) => call<any[]>(ADMIN, "select public.league_badge_run_groups($1,$2,'QMI','B7',$3)", [VERSION, CLOSED, scope]);
    expect(await groups("CLASS")).toEqual([{ id: CLASS_A, name: "School A · B7", cohort: 11 }]);
    expect(await groups("SCHOOL")).toEqual([{ id: SCHOOL, name: "School A", cohort: 11 }]);
    expect(await groups("REGION")).toEqual([{ id: REGION, name: "Test Region", cohort: 11 }]);
    expect(await groups("NATIONAL_OVERALL")).toEqual([]);
  });

  it("ranks the latest official results, shares ties and returns no identifiers", async () => {
    await addResult(L(3), 2, 89); // now level with L(1)
    await addResult(L(11), 2, 99, "PROVISIONAL"); // a latest revision that is not official leaves the learner out
    const run = await preview("CLASS", CLASS_A);
    expect(run).toMatchObject({ definition_key: "CLASS_BRONZE", cohort: 10, minimum_cohort: 10, maximum_rank: 40, awards_not_matching: 0 });
    expect(run.rows.slice(0, 3).map((r: any) => [r.name, r.rank, r.shared])).toEqual([["Learner1 Mensah", 1, true], ["Learner3 Mensah", 1, true], ["Learner2 Mensah", 3, false]]);
    expect(JSON.stringify(run)).not.toContain(AMA);
    expect(JSON.stringify(run)).not.toContain(SCHOOL);
  });

  it("refuses an open term, a missing group, an unknown scope and a group that is too small", async () => {
    await expect(preview("CLASS", CLASS_A, ADMIN, OPEN_TERM)).rejects.toThrow(/LG_BADGE_PERIOD_OPEN/);
    await expect(preview("CLASS", null)).rejects.toThrow(/LG_BADGE_GROUP_REQUIRED/);
    await expect(preview("NATIONAL_OVERALL", CLASS_A)).rejects.toThrow(/LG_BADGE_GROUP_REQUIRED/);
    await expect(preview("NATIONAL_SUBJECT", null)).rejects.toThrow(/LG_BADGE_SCOPE_UNKNOWN/);
    await q("update public.learner_consent set status='withdrawn' where user_id=$1", [L(10)]);
    await q("insert into public.learner_consent(user_id,status) values ($1,'withdrawn') on conflict (user_id) do nothing", [L(10)]);
    const small = await preview("CLASS", CLASS_A);
    expect(small).toMatchObject({ cohort: 9, rows: [] });
    await expect(issue("CLASS", CLASS_A, small.fingerprint)).rejects.toThrow(/LG_BADGE_COHORT_TOO_SMALL/);
    await q("delete from public.learner_consent where user_id=$1", [L(10)]);
    expect(await awards()).toBe(0);
  });
});

describe("issuing", () => {
  it("issues to the list that was looked at, once", async () => {
    const run = await preview("CLASS", CLASS_A);
    await expect(issue("CLASS", CLASS_A, "not-the-list")).rejects.toThrow(/LG_BADGE_RUN_CHANGED/);
    await expect(issue("CLASS", CLASS_A, run.fingerprint, GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    expect(await issue("CLASS", CLASS_A, run.fingerprint)).toEqual({ issued: 10, already: 0, held: 0 });
    expect(await issue("CLASS", CLASS_A, run.fingerprint)).toEqual({ issued: 0, already: 10, held: 0 });
    expect(await awards()).toBe(10);
    const [award] = await q<any>("select exact_rank, material, championship_stars, class_id, institution_id, region_id, award_period_id, policy_version_id, achievement_category, eligible_cohort from quizbox_league.badge_awards where recipient_user_id=$1", [KOFI]);
    expect(award).toEqual({ exact_rank: 3, material: "BRONZE", championship_stars: 1, class_id: CLASS_A, institution_id: SCHOOL, region_id: REGION, award_period_id: CLOSED, policy_version_id: VERSION, achievement_category: "Mastery", eligible_cohort: 10 });
    const after = await preview("CLASS", CLASS_A);
    expect(after.rows.every((r: any) => /^QB-/.test(r.credential_id) && r.award_status === "FINALIZED")).toBe(true);
    expect(await q("select count(*)::int n from public.audit_logs where action='league.badge_run_issued'")).toEqual([{ n: 2 }]);
  });

  it("refuses a list that changed since it was looked at, and counts awards that no longer match", async () => {
    const before = await preview("CLASS", CLASS_A);
    await addResult(L(2), 2, 95);
    await expect(issue("CLASS", CLASS_A, before.fingerprint)).rejects.toThrow(/LG_BADGE_RUN_CHANGED/);
    const now = await preview("CLASS", CLASS_A);
    expect(now.rows[0]).toMatchObject({ name: "Learner2 Mensah", rank: 1, award_rank: 3 });
    expect(now.awards_not_matching).toBe(3);
  });

  it("skips a held learner and issues to them after the hold is released", async () => {
    await q("insert into quizbox_league.integrity_holds(learner_user_id, kind, reason, placed_by) values ($1,'LEARNER','unusual answer pattern to check',$2)", [AMA, ADMIN]);
    const run = await preview("SCHOOL", SCHOOL);
    expect(run.rows.find((r: any) => r.name === "Learner1 Mensah")).toMatchObject({ held: true });
    expect(await issue("SCHOOL", SCHOOL, run.fingerprint)).toEqual({ issued: 9, already: 0, held: 1 });
    await q("insert into quizbox_league.integrity_hold_releases(hold_id, reason, released_by) select id, 'checked, nothing wrong', $1 from quizbox_league.integrity_holds", [ADMIN]);
    expect(await issue("SCHOOL", SCHOOL, run.fingerprint)).toEqual({ issued: 1, already: 9, held: 0 });
  });

  it("issues a national badge with no school or class on it", async () => {
    const run = await preview("NATIONAL_OVERALL", null);
    expect(await issue("NATIONAL_OVERALL", null, run.fingerprint)).toEqual({ issued: 10, already: 0, held: 0 });
    expect(await q("select distinct material, class_id, institution_id, region_id from quizbox_league.badge_awards where material='DIAMOND'")).toEqual([{ material: "DIAMOND", class_id: null, institution_id: null, region_id: null }]);
  });

  it("rolls back the functions and the switch, keeping the awards", async () => {
    const kept = await awards();
    await db.exec(read(ROLLBACK));
    await expect(preview("CLASS", CLASS_A)).rejects.toThrow(/does not exist/);
    expect(await q("select 1 from public.platform_settings where key=$1", [FLAG])).toEqual([]);
    expect(await awards()).toBe(kept);
    await db.exec(read(MIGRATION));
  });
});
