import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { ADMIN, ADMIN2, base, CHAIN, CLOSED, GH, GUARDIAN, L, POLICY, SCHOOL, VERSION } from "./league-chain-fixture";

// Working results out in batches and withdrawing a question: the real ledger, scoring and results migrations and the new one on isolated PostgreSQL
// with STAND-IN public tables. Nothing here has been run on Preview or Production.
const MIGRATION = "supabase/migrations/20261218010000_league_results_console.sql";
const ROLLBACK = "supabase/rollback/league_results_console.sql";
const FLAG = "flags.league_results_console_v1";
const MATH = id(801), TOPIC = id(802), Q1 = id(901), Q2 = id(902);

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec("set role authenticated");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const runs = () => call<any[]>(ADMIN, "select public.league_results_runs()");
const batch = (after: string | null, reason: string | null = null, limit = 2) => call<any>(ADMIN, "select public.league_results_compute_batch($1,$2,$3,$4,$5)", [VERSION, CLOSED, after, reason, limit]);
const all = async (reason: string | null = null) => {
  const total = { learners: 0, inserted: 0, unchanged: 0, calls: 0 };
  for (let after: string | null = null; ; ) {
    const r: any = await batch(after, reason);
    total.learners += r.learners; total.inserted += r.inserted; total.unchanged += r.unchanged; total.calls += 1;
    if (!r.next) return total;
    after = r.next;
  }
};
const impact = (question: string, user = ADMIN) => call<any>(user, "select public.league_question_impact($1)", [question]);
const withdraw = (question: string, expected: number, reason = "the marked answer was wrong", user = ADMIN) => call<any>(user, "select public.league_question_withdraw($1,$2,$3)", [question, reason, expected]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of [...CHAIN, MIGRATION, MIGRATION]) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%' and key <> $1", [FLAG]);
  await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'), ($2,$1,'topic','Fractions')", [MATH, TOPIC]);
  await q("insert into public.questions(id, curriculum_node_id) values ($1,$3), ($2,$3)", [Q1, Q2, TOPIC]);
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100)", [CLOSED, GH]);
  await q("insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ($1,$2,'pol','Policy',$3)", [POLICY, GH, ADMIN]);
  await q(`insert into quizbox_league.scoring_policy_versions(id, policy_id, version_no, status, parameters, effective_from, content_hash, drafted_by, contributors, decided_by, decided_at)
           values ($1,$2,1,'APPROVED',$3::jsonb,current_date - 300,'hash',$4::uuid,array[$4::uuid],$5,now())`,
    [VERSION, POLICY, JSON.stringify({ sample_cap: 8, level_codes: ["B7"], required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), ADMIN, ADMIN2]);
  for (let n = 1; n <= 3; n++) {
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7',current_date - 300,'VERIFIED','SCHOOL_STAFF')", [L(n), GH, SCHOOL]);
    for (const [question, outcome, marks] of [[Q1, "CORRECT", 1], [Q2, "INCORRECT", 0]] as const) {
      await q("select quizbox_league.ledger_append($1,'ASSIGNMENT',$2,(current_date - 150)::timestamptz,$3,$4,1,$5,null,$6,30,'INDEPENDENT','CONTROLLED')", [L(n), `${n}-${question}`, outcome, marks, question, TOPIC]);
    }
  }
}, 120_000);
afterAll(async () => { await db.close(); });

describe("results console", () => {
  it("ships off", async () => {
    expect((await q<any>("select value from public.platform_settings where key=$1", [FLAG]))[0].value).toBe(false);
    await expect(runs()).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(batch(null)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(impact(Q1)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await expect(withdraw(Q1, 3)).rejects.toThrow(/QB_FEATURE_DISABLED/);
    await q("update public.platform_settings set value='true'::jsonb where key=$1", [FLAG]);
  });

  it("is for administrators only", async () => {
    await expect(call(GUARDIAN, "select public.league_results_runs()")).rejects.toThrow(/LG_NOT_AUTHORISED/);
    await expect(impact(Q1, GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    await expect(withdraw(Q1, 3, "a long enough reason", GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
  });

  it("works every learner out in batches, and again stores nothing new", async () => {
    expect(await runs()).toMatchObject([{ version_id: VERSION, period_id: CLOSED, policy: "Policy", finished: true, learners: 3, learners_with_results: 0, last_worked_out: null }]);
    const first = await all();
    expect(first).toMatchObject({ learners: 3, calls: 2 });
    expect(first.inserted).toBeGreaterThan(0);
    expect(await all()).toMatchObject({ learners: 3, inserted: 0 });
    expect(await runs()).toMatchObject([{ learners_with_results: 3 }]);
  });

  it("withdraws a question only for the impact that was looked at, once", async () => {
    expect(await impact(Q1)).toMatchObject({ answers: 3, to_withdraw: 3, learners: 3, terms: [{ period_id: CLOSED, answers: 3 }] });
    await expect(withdraw(Q1, 2)).rejects.toThrow(/LG_QUESTION_IMPACT_CHANGED/);
    await expect(withdraw(Q1, 3, "short")).rejects.toThrow(/LG_QUESTION_REASON_REQUIRED/);
    expect(await withdraw(Q1, 3)).toMatchObject({ withdrawn: 3 });
    expect(await impact(Q1)).toMatchObject({ answers: 3, to_withdraw: 0 });
    expect(await withdraw(Q1, 0)).toMatchObject({ withdrawn: 0 });
    expect((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger"))[0].n).toBe(6);
  });

  it("then stores new revisions, which need a reason, and no longer counts the question", async () => {
    await expect(batch(null)).rejects.toThrow(/LG_REASON_REQUIRED/);
    const again = await all("question withdrawn");
    expect(again.inserted).toBeGreaterThan(0);
    const [row] = await q<any>("select revision_no, reason from quizbox_league.index_results where learner_user_id=$1 and index_code='QMI' order by revision_no desc limit 1", [L(1)]);
    expect(row).toMatchObject({ revision_no: 2, reason: "question withdrawn" });
    const [counted] = await q<any>(`select count(*)::int n from quizbox_league.evidence_status_events s join quizbox_league.evidence_ledger l on l.id = s.ledger_id where l.question_id=$1 and s.integrity_status='EXCLUDED'`, [Q1]);
    expect(counted.n).toBe(3);
  });

  it("rolls back, keeping what was recorded", async () => {
    await db.exec(read(ROLLBACK));
    await expect(runs()).rejects.toThrow(/does not exist/);
    expect((await q<any>("select count(*)::int n from quizbox_league.evidence_status_events"))[0].n).toBe(3);
    await db.exec(read(MIGRATION));
  });
});
