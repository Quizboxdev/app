import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { ADMIN, ADMIN2, AMA, base, CHAIN, CLOSED, GH, GUARDIAN, KOFI, L, OPEN_TERM, POLICY, SCHOOL, SPONSOR, STRANGER, UNCONSENTED, VERSION } from "./league-chain-fixture";

// Academic League, Phase 11 (M9): integrity and disputes. The League migrations the new one builds on (hierarchy to stored results, ranking contract, badge design, badge registry, publication) are applied
// UNCHANGED on isolated PostgreSQL, so holds are tested against the real badge issue and publication functions. public.* tables and quizbox_core helpers are STAND-INS with only the columns read.
// Stored results, the policy and the learners are written straight into the tables. Nothing here has been run on Preview or Production.
const BADGE_FIX = "supabase/migrations/20261213010000_league_badge_qualify_fix.sql";
const MIGRATION = "supabase/migrations/20261212010000_league_integrity.sql";
const ROLLBACK = "supabase/rollback/league_integrity.sql";

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await as(user);
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const bad = async (user: string | null, sql: string, params: unknown[], message: RegExp) => {
  await as(user);
  try { await expect(db.query(sql, params)).rejects.toThrow(message); } finally { await db.exec("reset role"); }
};
const flag = (key: string, on: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(on)]);
const count = async (table: string) => Number((await q<any>(`select count(*)::int n from ${table}`))[0].n);
const FLAG = "flags.league_integrity_v1";

const queue = (user: string) => call<any>(user, "select public.league_integrity_queue()");
const trail = async () => (await call<any[]>(ADMIN, "select public.league_integrity_trail(null, 500)"));
const setStatus = (ledger: string, integrity: string) => call(ADMIN, "select public.league_ledger_set_status($1,$2,'PENDING','looked at the timing')", [ledger, integrity]);
const hold = (kind: string, ref: string, user = ADMIN) => call<any>(user, "select public.league_integrity_hold_place($1,$2,'unusual answer pattern to check')", [kind, ref]);
const release = (h: string) => call<any>(ADMIN, "select public.league_integrity_hold_release($1,'checked, nothing wrong')", [h]);
let snap = 0;
const issue = (learner: string, period: string | null = CLOSED) => {
  snap += 1;
  return call<any>(ADMIN, "select public.league_badge_issue($1,'CLASS_BRONZE',2,20,'FINALIZED',$2,$3,'B7','Mathematics',$4)", [learner, `snapshot-${snap}`, GH, period]);
};
const prepare = async () => (await call<any>(ADMIN, "select public.league_publication_prepare($1,$2,'B7','MASTERY')", [VERSION, CLOSED])).snapshot_id as string;
const open = (user: string, learner: string, type: string, target: string, statement = "I think this figure is not right.") =>
  call<any>(user, "select public.league_review_open($1,$2,$3,$4)", [learner, type, target, statement]);
const decide = (user: string, dispute: string, outcome: string, message: string | null = null) =>
  call<any>(user, "select public.league_integrity_dispute_decide($1,$2,'internal: compared with the answer log',$3)", [dispute, outcome, message]);
const targets = (user: string, learner = AMA) => call<any>(user, "select public.league_review_targets($1)", [learner]);
const status = (user: string, learner = AMA) => call<any>(user, "select public.league_review_status($1)", [learner]);
const resultOf = async (learner: string, period = CLOSED) => (await q<any>("select id from quizbox_league.index_results where learner_user_id=$1 and period_id=$2 and index_code='QMI' order by revision_no desc limit 1", [learner, period]))[0].id as string;
const addResult = (learner: string, period: string, revision: number, value: number) => q(
  `insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, revision_no, status, value, document, input_fingerprint, reason)
   values ($1,'hash','QMI',$2,$3,$4,$5,'OFFICIAL',$6,'{}','fp',$7)`, [VERSION, GH, learner, period, revision, value, revision > 1 ? "corrected answer key" : null]);

let EVIDENCE = "";

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  for (const f of CHAIN) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%'");
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100), ($3,$2,'2026/2027',1,current_date - 30,current_date + 60)", [CLOSED, GH, OPEN_TERM]);
  await q("insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ($1,$2,'pol','Policy',$3)", [POLICY, GH, ADMIN]);
  await q("insert into quizbox_league.scoring_policy_versions(id, policy_id, version_no, status, parameters, effective_from, content_hash, drafted_by, contributors, decided_by, decided_at) values ($1,$2,1,'APPROVED','{}',current_date - 300,'hash',$3::uuid,array[$3::uuid],$4,now())", [VERSION, POLICY, ADMIN, ADMIN2]);
  for (let n = 1; n <= 11; n++) {
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7',current_date - 300,'VERIFIED','SCHOOL_STAFF')", [L(n), GH, SCHOOL]);
    await addResult(L(n), CLOSED, 1, 90 - n);
  }
  await addResult(AMA, OPEN_TERM, 1, 55);
  await db.exec(read(BADGE_FIX));
  await db.exec(read(MIGRATION));
  await q("select quizbox_league.ledger_append($1,'ASSIGNMENT','ref-1',now() - interval '5 days','CORRECT',1,1,null,null,null,null,'INDEPENDENT','CONTROLLED')", [AMA]);
  EVIDENCE = (await q<any>("select id from quizbox_league.evidence_ledger where source_ref='ref-1'"))[0].id;
}, 120_000);
afterAll(async () => { await db.close(); });

describe("ships off", () => {
  it("is seeded false and every function refuses", async () => {
    await q("update public.platform_settings set value='false'::jsonb where key=$1", [FLAG]);
    expect((await q<any>("select value from public.platform_settings where key=$1", [FLAG]))[0].value).toBe(false);
    for (const [sql, params] of [
      ["select public.league_integrity_queue()", []], ["select public.league_integrity_trail()", []], ["select public.league_integrity_dispute($1)", [AMA]],
      ["select public.league_integrity_flag_result($1,'FLAGGED','a long enough reason')", [AMA]], ["select public.league_integrity_hold_place('LEARNER',$1,'a long enough reason')", [AMA]],
      ["select public.league_integrity_hold_release($1,'a long enough reason')", [AMA]], ["select public.league_integrity_dispute_decide($1,'UPHELD','a long enough reason')", [AMA]],
      ["select public.league_review_targets($1)", [AMA]], ["select public.league_review_status($1)", [AMA]], ["select public.league_review_open($1,'RESULT',$1,'a long enough statement')", [AMA]],
    ] as const) await bad(ADMIN, sql, [...params], /QB_FEATURE_DISABLED/);
  });

  it("changes nothing in the existing decisions while off: no trail, no hold enforcement", async () => {
    // A hold left over from a time the switch was on.
    await q("insert into quizbox_league.integrity_holds(learner_user_id, kind, reason, placed_by) values ($1,'LEARNER','left over from before',$2)", [L(11), ADMIN]);
    await setStatus(EVIDENCE, "CLEAR");
    const award = await issue(L(11));
    expect(award.verification_status).toBe("FINALIZED");
    const s = await prepare();
    await call(ADMIN, "select public.league_publication_approve($1)", [s]);
    await call(ADMIN, "select public.league_publication_publish($1)", [s]);
    expect(await count("quizbox_league.integrity_audit")).toBe(0);
    await q("insert into quizbox_league.integrity_hold_releases(hold_id, reason, released_by) select id, 'test clean up only', $1 from quizbox_league.integrity_holds", [ADMIN]);
  });

  it("also needs the evidence ledger and hierarchy flags", async () => {
    await flag(FLAG, true);
    for (const key of ["flags.league_evidence_ledger", "flags.league_hierarchy"]) {
      await flag(key, false);
      await bad(ADMIN, "select public.league_integrity_queue()", [], /QB_FEATURE_DISABLED/);
      await flag(key, true);
    }
    expect((await queue(ADMIN)).counts).toEqual({ evidence: 0, results: 0, holds: 0, disputes: 0 });
  });
});

describe("who may call what", () => {
  it("no browser role can read a table and anon can call nothing", async () => {
    for (const t of ["result_flag_events", "integrity_holds", "integrity_hold_releases", "disputes", "dispute_decisions", "integrity_audit"]) await bad(ADMIN, `select * from quizbox_league.${t}`, [], /permission denied/);
    await bad(null, "select public.league_integrity_queue()", [], /permission denied/);
    await bad(null, "select public.league_review_status($1)", [AMA], /permission denied/);
  });
  it("only an administrator reaches the queue and the decisions", async () => {
    for (const user of [AMA, GUARDIAN, STRANGER]) {
      await bad(user, "select public.league_integrity_queue()", [], /LG_NOT_AUTHORISED/);
      await bad(user, "select public.league_integrity_trail()", [], /LG_NOT_AUTHORISED/);
      await bad(user, "select public.league_integrity_hold_place('LEARNER',$1,'a long enough reason')", [AMA], /LG_NOT_AUTHORISED/);
      await bad(user, "select public.league_integrity_flag_result($1,'FLAGGED','a long enough reason')", [await resultOf(AMA)], /LG_NOT_AUTHORISED/);
      await bad(user, "select public.league_integrity_dispute_decide($1,'UPHELD','a long enough reason')", [AMA], /LG_NOT_AUTHORISED/);
    }
  });
});

describe("the review queue", () => {
  it("lists a flagged ledger row until the existing status function decides it, and keeps both decisions in the trail", async () => {
    await setStatus(EVIDENCE, "FLAGGED");
    let x = await queue(ADMIN);
    expect(x.counts.evidence).toBe(1);
    expect(x.evidence[0]).toMatchObject({ ledger_id: EVIDENCE, learner_user_id: AMA, learner_name: "Learner1 Mensah", reason: "looked at the timing" });
    await setStatus(EVIDENCE, "CLEAR");
    x = await queue(ADMIN);
    expect(x.counts.evidence).toBe(0);
    expect((await trail()).filter((t) => t.action === "EVIDENCE_STATUS").map((t) => t.details.integrity_status)).toEqual(["CLEAR", "FLAGGED"]);
  });

  it("flags a stored result without changing it, and a later event decides it", async () => {
    const r = await resultOf(KOFI);
    await bad(ADMIN, "select public.league_integrity_flag_result($1,'CLEARED','never flagged at all')", [r], /LG_DECISION_INVALID/);
    await bad(ADMIN, "select public.league_integrity_flag_result($1,'FLAGGED','short')", [r], /LG_REASON_REQUIRED/);
    await bad(ADMIN, "select public.league_integrity_flag_result($1,'FLAGGED','a long enough reason')", [id(9999)], /LG_RESULT_NOT_FOUND/);
    await call(ADMIN, "select public.league_integrity_flag_result($1,'FLAGGED','finished far faster than usual')", [r]);
    const x = await queue(ADMIN);
    expect(x.results).toHaveLength(1);
    expect(x.results[0]).toMatchObject({ result_id: r, index: "QMI", period: { academic_year: "2025/2026", term: 1 } });
    await call(ADMIN, "select public.league_integrity_flag_result($1,'CLEARED','the timing is normal after all')", [r]);
    expect((await queue(ADMIN)).counts.results).toBe(0);
    expect(await count("quizbox_league.result_flag_events")).toBe(2);
  });
});

describe("holds", () => {
  it("blocks a badge for the held term (and one with no term) until released", async () => {
    const h = await hold("RESULT", await resultOf(KOFI));
    expect(h).toMatchObject({ learner_user_id: KOFI, period_id: CLOSED, index: "QMI" });
    await bad(ADMIN, "select public.league_integrity_hold_place('RESULT',$1,'a second hold of the same kind')", [await resultOf(KOFI)], /LG_HOLD_EXISTS/);
    await expect(issue(KOFI)).rejects.toThrow(/LG_HELD/);
    await expect(issue(KOFI, null)).rejects.toThrow(/LG_HELD/);
    expect((await issue(KOFI, OPEN_TERM)).verification_status).toBe("FINALIZED");
    expect((await issue(L(3))).verification_status).toBe("FINALIZED");
    expect((await queue(ADMIN)).counts.holds).toBe(1);
    await release(h.hold_id);
    await bad(ADMIN, "select public.league_integrity_hold_release($1,'releasing it again')", [h.hold_id], /LG_HOLD_RELEASED/);
    expect((await issue(KOFI)).verification_status).toBe("FINALIZED");
    expect((await queue(ADMIN)).counts.holds).toBe(0);
  });

  it("blocks approval and publication of a leaderboard with a held learner, and lets the existing revoke work", async () => {
    const draft = await prepare();
    const approved = await prepare();
    await call(ADMIN, "select public.league_publication_approve($1)", [approved]);
    const h = await hold("LEARNER", KOFI);
    await bad(ADMIN, "select public.league_publication_approve($1)", [draft], /LG_HELD/);
    await bad(ADMIN, "select public.league_publication_publish($1)", [approved], /LG_HELD/);
    expect((await q<any>("select count(*)::int n from quizbox_league.public_leaderboard_snapshots where status='PUBLISHED'"))[0].n).toBe(1);   // the one published earlier stays
    const award = (await q<any>("select id from quizbox_league.badge_awards where recipient_user_id=$1 limit 1", [KOFI]))[0].id;
    expect((await call<any>(ADMIN, "select public.league_badge_revoke($1,'checked and withdrawn')", [award])).verification_status).toBe("REVOKED");
    await release(h.hold_id);
    await call(ADMIN, "select public.league_publication_approve($1)", [draft]);
    await call(ADMIN, "select public.league_publication_publish($1)", [approved]);
    const actions = (await trail()).map((t) => t.action);
    for (const a of ["HOLD_PLACED", "HOLD_RELEASED", "BADGE_ISSUED", "BADGE_REVOKED", "PUBLICATION_APPROVED", "PUBLICATION_PUBLISHED", "PUBLICATION_RETIRED"]) expect(actions).toContain(a);
  });

  it("a hold from a badge covers that term, and does not stop a result being corrected", async () => {
    const award = (await issue(L(4))).id;
    const h = await hold("BADGE", award);
    expect(h).toMatchObject({ learner_user_id: L(4), period_id: CLOSED, index: null });
    await addResult(L(4), CLOSED, 2, 50);
    await expect(issue(L(4))).rejects.toThrow(/LG_HELD/);
    await release(h.hold_id);
  });
});

describe("asking for a review", () => {
  it("only the learner and a consented guardian see targets; others are told nothing", async () => {
    for (const user of [AMA, GUARDIAN]) {
      const t = await targets(user);
      expect(t.authorized).toBe(true);
      expect(t.targets.filter((x: any) => x.target_type === "RESULT")).toHaveLength(1);   // the closed term only is offered here: the running term's figure is not on a published board
    }
    for (const user of [UNCONSENTED, SPONSOR, STRANGER, ADMIN, KOFI]) {
      expect(await targets(user)).toEqual({ authorized: false, targets: [] });
      expect(await status(user)).toEqual({ authorized: false, requests: [] });
      await bad(user, "select public.league_review_open($1,'RESULT',$2,'please look at this again')", [AMA, await resultOf(AMA)], /LG_NOT_AUTHORISED/);
    }
    expect(JSON.stringify(await targets(AMA))).not.toMatch(/value|reason|hold/);
  });

  it("refuses another learner's result, a running term and a short statement with the same answer for unknown ids", async () => {
    for (const target of [await resultOf(KOFI), await resultOf(AMA, OPEN_TERM), id(9999)]) await bad(AMA, "select public.league_review_open($1,'RESULT',$2,'please look at this again')", [AMA, target], /LG_DISPUTE_TARGET_NOT_FOUND/);
    await bad(AMA, "select public.league_review_open($1,'RESULT',$2,'short')", [AMA, await resultOf(AMA)], /LG_STATEMENT_INVALID/);
  });

  it("opens once per result, is decided only by an administrator, and the learner sees the outcome and message but no internal reason", async () => {
    const d = await open(GUARDIAN, AMA, "RESULT", await resultOf(AMA));
    expect(d.status).toBe("OPEN");
    await addResult(AMA, CLOSED, 2, 91);
    await bad(AMA, "select public.league_review_open($1,'RESULT',$2,'asking again about it')", [AMA, await resultOf(AMA)], /LG_DISPUTE_OPEN/);
    const detail = await call<any>(ADMIN, "select public.league_integrity_dispute($1)", [d.dispute_id]);
    expect(detail).toMatchObject({ learner_user_id: AMA, opened_as: "GUARDIAN", status: "OPEN", facts: { revision_no: 1, latest_revision_no: 2 } });
    expect((await queue(ADMIN)).counts.disputes).toBe(1);
    await bad(AMA, "select public.league_integrity_dispute($1)", [d.dispute_id], /LG_NOT_AUTHORISED/);

    await decide(ADMIN, d.dispute_id, "REJECTED");
    await decide(ADMIN2, d.dispute_id, "UPHELD", "We corrected the figure.");
    const s = await status(AMA);
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toMatchObject({ status: "UPHELD", message: "We corrected the figure.", opened_as: "GUARDIAN", subject: { index: "QMI" } });
    expect(JSON.stringify(s)).not.toMatch(/internal|Admin|decided_by|hold|flag/);
    const again = await call<any>(ADMIN, "select public.league_integrity_dispute($1)", [d.dispute_id]);
    expect(again.decisions.map((x: any) => x.outcome)).toEqual(["REJECTED", "UPHELD"]);
    expect((await queue(ADMIN)).counts.disputes).toBe(0);
  });

  it("covers a badge, caps open requests at five and stops an administrator deciding their own family's request", async () => {
    const award = (await issue(AMA)).id;
    const first = await open(AMA, AMA, "BADGE", award);
    for (let i = 0; i < 4; i++) await open(AMA, AMA, "BADGE", (await issue(AMA)).id);
    const sixth = (await issue(AMA)).id;
    await bad(AMA, "select public.league_review_open($1,'BADGE',$2,'one too many requests')", [AMA, sixth], /LG_DISPUTE_LIMIT/);
    await q("insert into public.account_relationships(source_user_id,target_user_id,relationship_type,status,can_view_progress,consent_status) values ($1,$2,'guardian','active',true,'granted')", [ADMIN, AMA]);
    await bad(ADMIN, "select public.league_integrity_dispute_decide($1,'UPHELD','I know this family well')", [first.dispute_id], /LG_SELF_DECISION/);
    await decide(ADMIN2, first.dispute_id, "REJECTED");
    expect((await open(AMA, AMA, "BADGE", sixth)).status).toBe("OPEN");
  });
});

describe("append-only", () => {
  it("refuses update, delete and truncate of every record", async () => {
    for (const t of ["result_flag_events", "integrity_holds", "integrity_hold_releases", "disputes", "dispute_decisions", "integrity_audit"]) {
      await expect(q(`update quizbox_league.${t} set ${t === "integrity_audit" ? "action = 'x'" : t === "dispute_decisions" || t === "integrity_hold_releases" ? "reason = 'rewritten history'" : "learner_user_id = learner_user_id"}`)).rejects.toThrow(/LG_INTEGRITY_IMMUTABLE/);
      await expect(q(`delete from quizbox_league.${t}`)).rejects.toThrow(/LG_INTEGRITY_IMMUTABLE/);
      await expect(q(`truncate quizbox_league.${t} cascade`)).rejects.toThrow(/LG_INTEGRITY_IMMUTABLE/);
    }
  });
});

describe("erasure", () => {
  it("removes a learner's holds, requests, decisions and trail with the account, and nothing else", async () => {
    const h = await hold("LEARNER", L(5));
    await release(h.hold_id);
    const d = await open(L(5), L(5), "RESULT", await resultOf(L(5)));
    await decide(ADMIN, d.dispute_id, "REJECTED");
    const others = await count("quizbox_league.disputes") - 1;
    await q("delete from public.student_profiles where user_id=$1", [L(5)]);
    await q("delete from public.profiles where id=$1", [L(5)]);
    expect(await count("quizbox_league.disputes")).toBe(others);
    for (const t of ["integrity_holds", "integrity_audit", "disputes"]) expect((await q<any>(`select count(*)::int n from quizbox_league.${t} where learner_user_id=$1`, [L(5)]))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from quizbox_league.dispute_decisions where dispute_id=$1", [d.dispute_id]))[0].n).toBe(0);
  });
});

describe("rollback", () => {
  it("removes everything it added, leaves the existing records and applies again", async () => {
    const awards = await count("quizbox_league.badge_awards");
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select count(*)::int n from pg_proc where proname like 'league_integrity%' or proname like 'league_review%'"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from pg_trigger where tgname in ('badge_awards_hold_check','public_leaderboard_snapshots_hold_check','evidence_status_events_trail','badge_award_events_trail')"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from public.platform_settings where key=$1", [FLAG]))[0].n).toBe(0);
    expect(await count("quizbox_league.badge_awards")).toBe(awards);
    expect((await issue(KOFI)).verification_status).toBe("FINALIZED");
    await db.exec(read(MIGRATION));
    await db.exec(read(MIGRATION));
    expect((await q<any>("select count(*)::int n from public.platform_settings where key=$1", [FLAG]))[0].n).toBe(1);
  });
});
