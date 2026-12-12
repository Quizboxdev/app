import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, SCHOOLS, SPONSOR_OK, helpers, learner, makeDb, migration, read, staff, type Db } from "./interschool-fixture";

// Inter-school prize ledger (isolated PostgreSQL; the inter-school migrations and the prize migration are applied unchanged). The ledger never moves money: it records and controls.
const PRIZES = "20261223010000_interschool_prizes";
const ADMIN2 = "00000000-0000-4000-8000-0000000000a2";
const CASH = "interschool.cash_prizes_allowed";
let db: Db;
let t: ReturnType<typeof helpers>;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const uid = (school: number, n: number) => learner(school, 7, n);
const finalise = async (roundId: string) => { await t.closeRound(roundId); await t.as(ADMIN); return t.rpc<any>("select public.interschool_finalise_round($1)", [roundId]); };
const RULES = JSON.stringify([{ rank: 1, kind: "CASH", amount_minor: 20000, description: "First prize" }, { rank: 2, kind: "CASH", amount_minor: 10000 }, { rank: 3, kind: "AIRTIME", amount_minor: 5000 }]);

// A finished competition in one division: uid(1,1) scores 5, uid(2,1) 3, uid(2,2) 1, uid(1,2) did not play.
async function finished(opts: { rules?: string | null; settings?: Record<string, unknown>; organiser?: string; host?: string } = {}) {
  const c = await t.competition(opts.organiser ?? ADMIN, { settings: opts.settings, invite: SCHOOLS.slice(0, 2), host: opts.host });
  for (let s = 1; s <= 2; s++) await t.nominate(c.id, s, c.divisions[0], [uid(s, 1), uid(s, 2)]);
  const [round] = await t.rounds(c.divisions[0]);
  if (opts.rules !== null) { await t.as(opts.organiser ?? ADMIN); await t.rpc("select public.interschool_prize_rules_set($1,$2)", [c.id, opts.rules ?? RULES]); }
  await t.openRound(round);
  await t.play(uid(1, 1), round, 5); await t.play(uid(2, 1), round, 3); await t.play(uid(2, 2), round, 1);
  await finalise(round);
  return { ...c, round };
}
const prizes = async (competitionId: string) => await t.q<any>("select * from quizbox_interschool.prizes where competition_id=$1 order by rank", [competitionId]);
const generate = async (competitionId: string) => { await t.as(ADMIN); return t.rpc<any>("select public.interschool_prizes_generate($1)", [competitionId]); };

beforeAll(async () => {
  db = await makeDb(); await db.exec(migration(PRIZES)); t = helpers(db); await t.on();
  await t.q("insert into public.profiles values ($1,'admin','active','Second Admin','admin2@example.com')", [ADMIN2]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("does nothing until the owner switches the prize flag on, even with inter-school competitions on", async () => {
    await t.as(ADMIN);
    await err("select public.interschool_my_prizes()", [], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_prize_rules_set($1,'[]')", [ADMIN], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_prizes_generate($1)", [ADMIN], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_prize_approve($1)", [ADMIN], /QB_FEATURE_DISABLED/);
  });
  it("re-applies cleanly, adds default-off switches and gives browsers no table access", async () => {
    await t.q("select 1");
    await db.exec(migration(PRIZES));
    const rows = await t.q<any>("select key, value from public.platform_settings where key in ('flags.interschool_prizes', $1) order by key", [CASH]);
    expect(rows.map((r: any) => [r.key, r.value])).toEqual([["flags.interschool_prizes", false], [CASH, false]]);
    await t.setting("flags.interschool_prizes", true);
    await t.as(ADMIN);
    for (const table of ["prize_rules", "prizes", "prize_events"]) await err(`select * from quizbox_interschool.${table}`, [], /permission denied/);
    await t.as(null);
    await err("select public.interschool_my_prizes()", [], /permission denied/);
  });
});

describe("prize rules", () => {
  it("keeps real-cash prizes closed until the owner records a decision, while airtime and goods are allowed", async () => {
    const c = await t.competition(ADMIN, { publish: false });
    await t.as(ADMIN);
    await err("select public.interschool_prize_rules_set($1,$2)", [c.id, RULES], /IS_CASH_PRIZES_OFF/);
    const ok = await t.rpc<any>("select public.interschool_prize_rules_set($1,$2)", [c.id, JSON.stringify([{ rank: 1, kind: "AIRTIME", amount_minor: 5000 }, { rank: 2, kind: "GOODS", description: "A school bag" }])]);
    expect(ok.rules).toBe(2);
    await t.setting(CASH, true);
    expect((await t.rpc<any>("select public.interschool_prize_rules_set($1,$2)", [c.id, RULES])).rules).toBe(3);
    expect(await t.rpc<any[]>("select public.interschool_prize_rules($1)", [c.id])).toHaveLength(3);
    await t.setting(CASH, false);
  });
  it("refuses rules that make no sense", async () => {
    const c = await t.competition(ADMIN, { publish: false });
    await t.as(ADMIN);
    const bad = [[{ rank: 1, kind: "AIRTIME", amount_minor: 100 }, { rank: 1, kind: "GOODS" }], [{ rank: 0, kind: "GOODS" }], [{ rank: 11, kind: "GOODS" }], [{ rank: 1, kind: "AIRTIME", amount_minor: 0 }],
      [{ rank: 1, kind: "AIRTIME", amount_minor: 2000000 }], [{ rank: 1, kind: "GOLD", amount_minor: 100 }], [{ rank: "x", kind: "GOODS" }], "nope"];
    for (const rules of bad) await err("select public.interschool_prize_rules_set($1,$2)", [c.id, JSON.stringify(rules)], /IS_PRIZE_RULES_INVALID/);
  });
  it("lets the organiser set rules but not read or change another organiser's, and copies them to another competition", async () => {
    const mine = await t.competition(SPONSOR_OK, { publish: false });
    const other = await t.competition(staff(1), { publish: false, host: SCHOOLS[0] });
    await t.as(SPONSOR_OK);
    await t.rpc("select public.interschool_prize_rules_set($1,$2)", [mine.id, JSON.stringify([{ rank: 1, kind: "GOODS", description: "Trophy" }])]);
    await err("select public.interschool_prize_rules_set($1,'[]')", [other.id], /IS_NOT_AUTHORISED/);
    await err("select public.interschool_prize_rules($1)", [other.id], /IS_NOT_AUTHORISED/);
    const next = await t.competition(SPONSOR_OK, { publish: false });
    await t.as(SPONSOR_OK);
    expect((await t.rpc<any>("select public.interschool_prize_rules_copy($1,$2)", [mine.id, next.id])).rules).toBe(1);
    expect(await t.rpc<any[]>("select public.interschool_prize_rules($1)", [next.id])).toEqual([{ rank: 1, kind: "GOODS", amount_minor: 0, description: "Trophy" }]);
  });
});

describe("winners", () => {
  it("creates prizes only from final results, only for an administrator, and only once", async () => {
    await t.setting(CASH, true);
    const c = await finished();
    await t.as(staff(1)); await err("select public.interschool_prizes_generate($1)", [c.id], /IS_NOT_AUTHORISED/);
    await t.as(uid(1, 1)); await err("select public.interschool_prizes_generate($1)", [c.id], /IS_NOT_AUTHORISED/);
    const first = await generate(c.id);
    expect(first).toMatchObject({ created: 3, total: 3 });
    const rows = await prizes(c.id);
    expect(rows.map((r: any) => [r.rank, r.user_id, r.kind, r.amount_minor, r.status])).toEqual([
      [1, uid(1, 1), "CASH", 20000, "AWAITING_CLAIM"], [2, uid(2, 1), "CASH", 10000, "AWAITING_CLAIM"], [3, uid(2, 2), "AIRTIME", 5000, "AWAITING_CLAIM"]]);
    expect((await generate(c.id)).created).toBe(0);
    expect((await t.q<any>("select count(*)::int n from public.notifications where recipient_user_id=$1 and title='You won a prize'", [uid(1, 1)]))[0].n).toBe(1);
    await t.as(ADMIN); await err("select public.interschool_prize_rules_set($1,'[]')", [c.id], /IS_PRIZES_GENERATED|IS_INVALID_TRANSITION/);
  });
  it("is refused before the competition is complete and while a dispute is open", async () => {
    await t.setting(CASH, true);
    const c = await t.competition(ADMIN, { invite: SCHOOLS.slice(0, 2) });
    await t.as(ADMIN);
    await t.rpc("select public.interschool_prize_rules_set($1,$2)", [c.id, JSON.stringify([{ rank: 1, kind: "GOODS" }])]);
    await err("select public.interschool_prizes_generate($1)", [c.id], /IS_PRIZE_RESULTS_NOT_FINAL/);
    const d = await finished({ rules: JSON.stringify([{ rank: 1, kind: "GOODS" }]) });
    await t.q("insert into quizbox_interschool.disputes(competition_id, round_id, raised_by, reason) values ($1,$2,$3,'Scores look wrong to us')", [d.id, d.round, staff(1)]);
    await err("select public.interschool_prizes_generate($1)", [d.id], /IS_PRIZE_DISPUTES_OPEN/);
  });
  it("needs rules, and for cash a recorded decision and a cleared sponsor invoice", async () => {
    await t.setting(CASH, true);
    const none = await finished({ rules: null });
    await t.as(ADMIN); await err("select public.interschool_prizes_generate($1)", [none.id], /IS_NO_PRIZE_RULES/);
    const c = await finished();
    await t.setting(CASH, false);
    await t.as(ADMIN); await err("select public.interschool_prizes_generate($1)", [c.id], /IS_CASH_PRIZES_OFF/);
    await t.setting(CASH, true);
    await t.q("update quizbox_interschool.competitions set funding='SPONSORED', funding_cleared_at=null where id=$1", [c.id]);
    await t.as(ADMIN); await err("select public.interschool_prizes_generate($1)", [c.id], /IS_FUNDING_REQUIRED/);
    await t.q("update quizbox_interschool.competitions set funding_cleared_at=now() where id=$1", [c.id]);
    expect((await generate(c.id)).created).toBe(3);
  });
  it("refuses to guess when two learners tie at a prized rank", async () => {
    await t.setting(CASH, true);
    const c = await finished();
    await t.q("update quizbox_interschool.round_results set rank=2 where round_id=$1 and candidate_id in (select id from quizbox_interschool.candidates where user_id in ($2,$3))", [c.round, uid(2, 1), uid(2, 2)]);
    await t.as(ADMIN); await err("select public.interschool_prizes_generate($1)", [c.id], /IS_PRIZE_TIE/);
    expect(await prizes(c.id)).toHaveLength(0);
  });
  it("holds a managed (under 13) learner's prize until an administrator has checked with the guardian", async () => {
    await t.setting(CASH, true);
    const c = await finished();
    await t.q("update public.student_profiles set managed_by=$2 where user_id=$1", [uid(1, 1), staff(1)]);
    await generate(c.id);
    const winner = (await prizes(c.id))[0];
    expect(winner).toMatchObject({ status: "HELD", hold_reason: "GUARDIAN_REQUIRED", held_from: "AWAITING_CLAIM" });
    await t.as(uid(1, 1)); await err("select public.interschool_prize_claim($1,'Ama Owusu','0244123456')", [winner.id], /IS_INVALID_TRANSITION/);
    await t.as(ADMIN);
    expect((await t.rpc<any>("select public.interschool_prize_set_hold($1,false,'Guardian confirmed by phone')", [winner.id])).status).toBe("AWAITING_CLAIM");
    await t.q("update public.student_profiles set managed_by=null where user_id=$1", [uid(1, 1)]);
  });
});

describe("claim, check, approve, pay", () => {
  let c: Awaited<ReturnType<typeof finished>>;
  let first: any;
  beforeAll(async () => { await t.setting(CASH, true); c = await finished(); await generate(c.id); first = (await prizes(c.id))[0]; });

  it("is claimed by the winner only, with a real Ghana phone number, and flags a name that does not match", async () => {
    await t.as(uid(2, 1)); await err("select public.interschool_prize_claim($1,'Kofi Owusu','0244123456')", [first.id], /IS_NOT_AUTHORISED/);
    await t.as(uid(1, 1));
    await err("select public.interschool_prize_claim($1,'Kofi Owusu','12345')", [first.id], /IS_PHONE_INVALID/);
    await err("select public.interschool_prize_claim($1,'Kofi Owusu','0144123456')", [first.id], /IS_PHONE_INVALID/);
    await err("select public.interschool_prize_claim($1,'  ','0244123456')", [first.id], /IS_NAME_REQUIRED/);
    expect(await t.rpc<any>("select public.interschool_prize_claim($1,'Someone Else','+233 24 412 3456')", [first.id])).toMatchObject({ status: "CLAIMED", name_match: false });
    expect((await prizes(c.id))[0].payee_phone).toBe("0244123456");
    // claiming again corrects the details before anyone has verified them
    expect(await t.rpc<any>("select public.interschool_prize_claim($1,'Learner171 Owusu','024-412-3456')", [first.id])).toMatchObject({ name_match: true });
  });
  it("needs a verifying administrator and then a different one to approve, and only then a payment reference", async () => {
    await t.as(ADMIN);
    await err("select public.interschool_prize_approve($1)", [first.id], /IS_INVALID_TRANSITION/);
    await err("select public.interschool_prize_mark_paid($1,'MOMO-1001')", [first.id], /IS_INVALID_TRANSITION/);
    await err("select public.interschool_prize_verify($1,'ok')", [first.id], /IS_REASON_REQUIRED/);
    await t.rpc("select public.interschool_prize_verify($1,'Checked with the headteacher by phone')", [first.id]);
    await err("select public.interschool_prize_approve($1)", [first.id], /IS_SECOND_APPROVER_REQUIRED/);
    await err("select public.interschool_prize_mark_paid($1,'MOMO-1001')", [first.id], /IS_INVALID_TRANSITION/);
    await t.as(ADMIN2);
    expect((await t.rpc<any>("select public.interschool_prize_approve($1)", [first.id])).status).toBe("APPROVED");
    await err("select public.interschool_prize_mark_paid($1,'abc')", [first.id], /IS_REFERENCE_INVALID/);
    expect((await t.rpc<any>("select public.interschool_prize_mark_paid($1,'MOMO-1001')", [first.id])).status).toBe("PAID");
    const row = (await prizes(c.id))[0];
    expect(row).toMatchObject({ status: "PAID", payment_reference: "MOMO-1001", verified_by: ADMIN, approved_by: ADMIN2, paid_by: ADMIN2 });
    expect((await t.q<any>("select action from quizbox_interschool.prize_events where prize_id=$1 order by id", [first.id])).map((e: any) => e.action)).toEqual(["GENERATED", "CLAIMED", "CLAIMED", "VERIFIED", "APPROVED", "PAID"]);
  });
  it("makes a name that does not match carry a fuller note, never reuses a reference, and keeps a paid prize final", async () => {
    const second = (await prizes(c.id))[1];
    await t.as(uid(2, 1)); await t.rpc("select public.interschool_prize_claim($1,'A Different Person','0551234567')", [second.id]);
    await t.as(ADMIN);
    await err("select public.interschool_prize_verify($1,'Looks fine')", [second.id], /IS_REASON_REQUIRED/);
    await t.rpc("select public.interschool_prize_verify($1,'Mother, confirmed by the school, ID seen at the office')", [second.id]);
    await t.as(ADMIN2); await t.rpc("select public.interschool_prize_approve($1)", [second.id]);
    await err("select public.interschool_prize_mark_paid($1,'momo-1001')", [second.id], /IS_REFERENCE_USED/);
    await t.rpc("select public.interschool_prize_mark_paid($1,'MOMO-1002')", [second.id]);
    await err("select public.interschool_prize_void($1,'Changed our minds about this')", [second.id], /IS_INVALID_TRANSITION/);
    await err("select public.interschool_prize_set_hold($1,true,'Doubt about the winner')", [second.id], /IS_INVALID_TRANSITION/);
    expect((await t.q<any>("select count(*)::int n from public.notifications where recipient_user_id=$1 and title='Your prize has been sent'", [uid(2, 1)]))[0].n).toBe(1);
  });
  it("can be held and released without losing its place, and voided with a reason so the rank is not issued again", async () => {
    const third = (await prizes(c.id))[2];
    await t.as(uid(2, 2)); await t.rpc("select public.interschool_prize_claim($1,'Learner222 Owusu','0201234567')", [third.id]);
    await t.as(ADMIN);
    await err("select public.interschool_prize_set_hold($1,true,'x')", [third.id], /IS_REASON_REQUIRED/);
    expect((await t.rpc<any>("select public.interschool_prize_set_hold($1,true,'Doubt about the winner')", [third.id])).status).toBe("HELD");
    await err("select public.interschool_prize_verify($1,'Checked with the school')", [third.id], /IS_INVALID_TRANSITION/);
    expect((await t.rpc<any>("select public.interschool_prize_set_hold($1,false,'Doubt cleared')", [third.id])).status).toBe("CLAIMED");
    await err("select public.interschool_prize_void($1,'short')", [third.id], /IS_REASON_REQUIRED/);
    expect((await t.rpc<any>("select public.interschool_prize_void($1,'Disqualified after a late dispute')", [third.id])).status).toBe("VOID");
    expect((await generate(c.id)).created).toBe(0);
    expect((await prizes(c.id))[2].status).toBe("VOID");
  });
  it("stops cash being approved or paid if the owner switches the cash decision off again", async () => {
    const d = await finished();
    await generate(d.id);
    const p = (await prizes(d.id))[0];
    await t.as(uid(1, 1)); await t.rpc("select public.interschool_prize_claim($1,'Learner171 Owusu','0244123456')", [p.id]);
    await t.as(ADMIN); await t.rpc("select public.interschool_prize_verify($1,'Checked with the school')", [p.id]);
    await t.setting(CASH, false);
    await t.as(ADMIN2); await err("select public.interschool_prize_approve($1)", [p.id], /IS_CASH_PRIZES_OFF/);
    await t.setting(CASH, true);
  });
});

describe("who can see what", () => {
  it("shows a winner only their own prizes and payee details, the organiser no phone numbers, and an administrator everything", async () => {
    await t.setting(CASH, true);
    const c = await finished({ organiser: staff(1), host: SCHOOLS[0] });
    await t.as(ADMIN); await t.rpc("select public.interschool_prizes_generate($1)", [c.id]);
    const p = (await prizes(c.id))[0];
    await t.as(uid(1, 1)); await t.rpc("select public.interschool_prize_claim($1,'Learner171 Owusu','0244123456')", [p.id]);
    const mine = (await t.rpc<any[]>("select public.interschool_my_prizes()")).filter((x) => x.competition_id === c.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ rank: 1, payee_phone: "0244123456", status: "CLAIMED" });
    await t.as(uid(2, 1));
    expect((await t.rpc<any[]>("select public.interschool_my_prizes()")).filter((x) => x.competition_id === c.id).map((x) => x.rank)).toEqual([2]);
    await t.as(staff(1));
    const forOrganiser = await t.rpc<any[]>("select public.interschool_prizes_for($1)", [c.id]);
    expect(forOrganiser).toHaveLength(3);
    expect(JSON.stringify(forOrganiser)).not.toMatch(/0244123456|payee|payment_reference/);
    expect(forOrganiser[0].winner).toMatch(/Learner171/);
    await t.as(staff(2)); await err("select public.interschool_prizes_for($1)", [c.id], /IS_NOT_AUTHORISED/);
    await t.as(SPONSOR_OK); await err("select public.interschool_prizes_for($1)", [c.id], /IS_NOT_AUTHORISED/);
    await t.as(ADMIN);
    expect((await t.rpc<any[]>("select public.interschool_prizes_for($1)", [c.id]))[0]).toMatchObject({ payee_phone: "0244123456", name_match: true });
  });
});

describe("reversal", () => {
  it("removes only what the prize migration added and leaves competitions and results", async () => {
    await t.q("select 1");
    await db.exec(read("supabase/rollback/interschool_prizes.sql"));
    expect((await t.q<any>("select to_regclass('quizbox_interschool.prizes') a, to_regclass('quizbox_interschool.prize_rules') b, to_regclass('quizbox_interschool.prize_events') c"))[0]).toEqual({ a: null, b: null, c: null });
    expect((await t.q<any>("select count(*)::int n from pg_proc where proname like 'interschool\\_prize%' or proname = 'interschool_my_prizes'"))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key in ('flags.interschool_prizes', $1)", [CASH]))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from quizbox_interschool.round_results"))[0].n).toBeGreaterThan(0);
    await db.exec(migration(PRIZES));
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key in ('flags.interschool_prizes', $1)", [CASH]))[0].n).toBe(2);
  });
});
