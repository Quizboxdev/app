import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 10 slice F: the passport's practice and competition activity. The hierarchy migration is applied unchanged on isolated PostgreSQL.
// Accounts, schools, markets and the quizbox_core helpers are stand-ins (as in league-hierarchy-sql.test.ts). quizbox_league.evidence_ledger and evidence_status_events are STAND-INS with the
// columns the reader uses (no foreign keys, no append-only trigger); the real tables are checked by league-ledger-sql.test.ts. Integration with the real table is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261209040000_league_passport_activity.sql";
const ROLLBACK = "supabase/rollback/league_passport_activity.sql";

const GH = id(1001);
const ADMIN = id(1), GUARDIAN = id(21), STRANGER = id(22), AMA = id(101), KOFI = id(102);
const SCHOOL_A = id(201), SCHOOL_B = id(202), CLASS_A7 = id(301), CLASS_B8 = id(302);
const P_OLD = id(401), P_NOW = id(402);

const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text);
  create table public.markets(id uuid primary key, name text);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text);
  create table public.account_relationships(source_user_id uuid, target_user_id uuid, status text, can_view_progress boolean, consent_status text, valid_from timestamptz default now() - interval '1 day', valid_until timestamptz);
  create table public.audit_logs(id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text, entity_type text, entity_id uuid, status text, details jsonb, created_at timestamptz default now());
  create table public.platform_settings(key text not null, value jsonb not null, description text, scope_type text not null default 'global', scope_id uuid);
  create schema quizbox_core;
  create function quizbox_core.audit(p_action text,p_entity_type text,p_entity uuid,p_details jsonb default '{}') returns void language sql security definer set search_path='' as $$
    insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,status,details) values(auth.uid(),p_action,p_entity_type,p_entity,'pass',coalesce(p_details,'{}')) $$;
  create function quizbox_core.setting(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns jsonb language sql stable security definer set search_path='' as $$
    select coalesce((select value from public.platform_settings where key=p_key and scope_type=p_scope_type and scope_id is not distinct from p_scope), (select value from public.platform_settings where key=p_key and scope_type='global')) $$;
  create function quizbox_core.flag(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns boolean language sql stable security definer set search_path='' as $$ select coalesce(quizbox_core.setting(p_key,p_scope_type,p_scope)='true'::jsonb,false) $$;
  create function quizbox_core.relationship_allows(p_source uuid,p_target uuid,p_perm text) returns boolean language sql stable security definer set search_path='' as $$
    select p_perm = 'can_view_progress' and exists(select 1 from public.account_relationships r where r.source_user_id=p_source and r.target_user_id=p_target and r.status='active'
      and r.valid_from<=now() and (r.valid_until is null or r.valid_until>now()) and r.consent_status in ('granted','not_required') and r.can_view_progress) $$;
  create function public.qb_challenge_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('admin','owner') and p.status='active') $$;
  insert into public.profiles values ('${ADMIN}','admin','active'),('${GUARDIAN}','user','active'),('${STRANGER}','user','active'),('${AMA}','user','active'),('${KOFI}','user','active');
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Ashanti','Kumasi',now());
  insert into public.institution_memberships values ('${SCHOOL_A}','${AMA}','student','active'),('${SCHOOL_B}','${AMA}','student','active'),('${SCHOOL_A}','${KOFI}','student','active');
  insert into public.classes values ('${CLASS_A7}','${SCHOOL_A}','B7'),('${CLASS_B8}','${SCHOOL_B}','B8');
  insert into public.account_relationships values ('${GUARDIAN}','${AMA}','active',true,'granted',now() - interval '1 day',null);
`;

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const activity = async (learner: string) => (await db.query<{ c: any }>("select public.league_passport_activity($1) c", [learner])).rows[0].c;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const setFlag = (key: string, value: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(value)]);
let seq = 0;
const ev = (learner: string, source: string, period: string | null, outcome: string, got: number, avail: number, at: string) => { seq += 1; return q(
  `insert into quizbox_league.evidence_ledger(id, learner_user_id, source, source_ref, occurred_at, outcome, marks_awarded, marks_available, period_id, response_seconds, question_id)
   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,42,$10)`, [id(800 + seq), learner, source, "ref-secret-" + seq, at, outcome, got, avail, period, id(9000 + seq)]); };
const review = (n: number, status: string) => q("insert into quizbox_league.evidence_status_events(ledger_id, integrity_status, eligibility, reason) values ($1,$2,'INELIGIBLE','private review reason')", [id(800 + n), status]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(HIERARCHY));
  await db.exec(`
    create table quizbox_league.evidence_ledger(id uuid primary key, learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric,
      period_id uuid, response_seconds integer, question_id uuid);
    create table quizbox_league.evidence_status_events(seq bigint generated always as identity primary key, ledger_id uuid, integrity_status text, eligibility text, reason text);
    insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values
      ('${P_OLD}','${GH}','2025/2026',3,current_date - 400,current_date - 300), ('${P_NOW}','${GH}','2026/2027',1,current_date - 30,current_date + 60);
  `);
  await db.exec(read(MIGRATION));
  // Ama, this term: practice 4 rows on 2 days (3 answered: 2 correct 1 wrong, plus 1 unanswered), a challenge and a sponsor row (both competition), an assignment and a mock.
  await ev(AMA, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-01T09:00:00Z");   // 1
  await ev(AMA, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-01T09:05:00Z");   // 2
  await ev(AMA, "PRACTICE", P_NOW, "INCORRECT", 0, 1, "2026-12-02T09:00:00Z"); // 3
  await ev(AMA, "PRACTICE", P_NOW, "UNANSWERED", 0, 1, "2026-12-02T09:10:00Z"); // 4
  await ev(AMA, "CHALLENGE", P_NOW, "CORRECT", 2, 2, "2026-12-03T09:00:00Z");  // 5
  await ev(AMA, "SPONSOR", P_NOW, "INCORRECT", 0, 2, "2026-12-03T09:05:00Z");  // 6
  await ev(AMA, "ASSIGNMENT", P_NOW, "CORRECT", 1, 1, "2026-12-04T09:00:00Z"); // 7
  await ev(AMA, "MOCK", P_NOW, "CORRECT", 1, 1, "2026-12-05T09:00:00Z");       // 8
  // An earlier term, and a row with no period.
  await ev(AMA, "PRACTICE", P_OLD, "CORRECT", 1, 1, "2026-03-01T09:00:00Z");   // 9
  await ev(AMA, "PRACTICE", null, "CORRECT", 1, 1, "2026-02-01T09:00:00Z");    // 10
  // Rows an integrity review has flagged or excluded, and one that was flagged and then cleared.
  await ev(AMA, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-06T09:00:00Z");   // 11 flagged
  await ev(AMA, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-07T09:00:00Z");   // 12 excluded
  await ev(AMA, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-08T09:00:00Z");   // 13 flagged then clear
  await review(11, "FLAGGED"); await review(12, "EXCLUDED"); await review(13, "FLAGGED"); await review(13, "CLEAR");
  await ev(KOFI, "PRACTICE", P_NOW, "CORRECT", 1, 1, "2026-12-01T09:00:00Z");  // 14
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("is refused until its own flag and both dependencies are on", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_passport_activity_v1'"))[0].value).toBe(false);
    await as(AMA);
    await err("select public.league_passport_activity($1)", [AMA], /QB_FEATURE_DISABLED/);
    await q("insert into public.platform_settings(key,value) values ('flags.league_evidence_ledger','false'::jsonb)");
    await setFlag("flags.league_hierarchy", true);
    await setFlag("flags.league_passport_activity_v1", true);
    await as(AMA);
    await err("select public.league_passport_activity($1)", [AMA], /QB_FEATURE_DISABLED/);
    await setFlag("flags.league_evidence_ledger", true);
  });
  it("gives browsers no table access, and no access without signing in", async () => {
    await as(AMA);
    await err("select * from quizbox_league.evidence_ledger", [], /permission denied/);
    await as(null);
    await err("select public.league_passport_activity($1)", [AMA], /permission denied/);
  });
});

describe("who can read it", () => {
  it("the learner reads their own; a stranger and another learner read nothing", async () => {
    await as(AMA);
    expect((await activity(AMA)).authorized).toBe(true);
    await as(STRANGER);
    expect(await activity(AMA)).toEqual({ authorized: false, periods: [], counts: null });
    await as(KOFI);
    expect((await activity(AMA)).authorized).toBe(false);
  });
  it("a consented guardian and an administrator can read it; pending consent is refused", async () => {
    await as(GUARDIAN);
    expect((await activity(AMA)).authorized).toBe(true);
    await as(ADMIN);
    expect((await activity(AMA)).authorized).toBe(true);
    await q("update public.account_relationships set consent_status = 'pending'");
    await as(GUARDIAN);
    expect((await activity(AMA)).authorized).toBe(false);
    await q("update public.account_relationships set consent_status = 'granted'");
  });
  it("refuses a missing learner", async () => {
    await as(AMA);
    await err("select public.league_passport_activity(null)", [], /LG_ARGUMENT_REQUIRED/);
  });
});

describe("what it shows", () => {
  it("groups by term, newest first, with the term that has no period last", async () => {
    await as(AMA);
    const a = await activity(AMA);
    expect(a.periods.map((p: any) => p.period)).toEqual([{ academic_year: "2026/2027", term: 1 }, { academic_year: "2025/2026", term: 3 }, null]);
  });
  it("counts each stream, treats challenges and sponsor rows as competition, and keeps unanswered apart", async () => {
    await as(AMA);
    const now = (await activity(AMA)).periods[0].streams;
    expect(now.map((s: any) => s.stream)).toEqual(["PRACTICE", "ASSIGNMENT", "COMPETITION", "MOCK"]);
    expect(now[0]).toMatchObject({ answered: 4, correct: 3, incorrect: 1, unanswered: 1, active_days: 3 });
    expect(Number(now[0].accuracy_pct)).toBe(75);
    expect(now[2]).toMatchObject({ answered: 2, correct: 1, incorrect: 1, unanswered: 0, active_days: 1 });
    expect(Number(now[2].accuracy_pct)).toBe(50);
  });
  it("leaves out flagged and excluded rows without saying so, and keeps a row that was cleared", async () => {
    await as(AMA);
    const a = await activity(AMA);
    // Row 13 was cleared, so it counts; 11 and 12 do not. Practice this term: rows 1, 2, 3 and 13 are answered (row 4 is not).
    expect(a.periods[0].streams[0].answered).toBe(4);
    expect(a.counts).toEqual({ answers: 10, active_days: 8 });
    const text = JSON.stringify(a);
    for (const word of ["FLAGGED", "EXCLUDED", "private review reason", "review"]) expect(text).not.toContain(word);
  });
  it("returns only the contract keys and no source, reference, question, time or other learner data", async () => {
    await as(AMA);
    const a = await activity(AMA);
    expect(Object.keys(a.periods[0]).sort()).toEqual(["period", "streams"]);
    expect(Object.keys(a.periods[0].streams[0]).sort()).toEqual(["accuracy_pct", "active_days", "answered", "correct", "incorrect", "stream", "unanswered"]);
    const text = JSON.stringify(a);
    for (const secret of ["ref-secret", "response_seconds", "question", KOFI, ADMIN]) expect(text).not.toContain(secret);
  });
  it("is empty but valid for a learner with no evidence, and a read writes nothing", async () => {
    await q("delete from quizbox_league.evidence_ledger where learner_user_id=$1", [KOFI]);
    await as(KOFI);
    const auditBefore = (await q("select count(*)::int n from public.audit_logs"))[0].n;
    expect(await activity(KOFI)).toMatchObject({ authorized: true, periods: [], counts: { answers: 0, active_days: 0 } });
    expect((await q("select count(*)::int n from public.audit_logs"))[0].n).toBe(auditBefore);
  });
});

describe("rollback", () => {
  it("removes the reader and the flag, and leaves the ledger", async () => {
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_passport_activity','require_passport_activity_on')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_passport_activity_v1'"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.evidence_ledger where learner_user_id=$1", [AMA]))[0].n).toBe(13);
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from pg_proc where proname = 'league_passport_activity'"))[0].n).toBe(1);
  });
});
