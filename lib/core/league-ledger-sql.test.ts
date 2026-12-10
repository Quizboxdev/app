import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice A): the evidence ledger foundation. The Phase 01 migrations (foundation, backfill, sync; the roster migration only adds read functions) and the ledger migration are applied unchanged on isolated PostgreSQL.
// The tables the League reads (profiles, schools, classes, levels, relationships, the audit log) are stand-ins with only the columns the migrations use; quizbox_core.audit and .flag have the real
// behaviour, and qb_challenge_admin is a simplified stand-in. Integration with the real definitions, and with any real writer, is NOT proven here: no adapter exists yet.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const MIGRATION = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ROLLBACK = "supabase/rollback/league_evidence_ledger.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);          // learner n
const Q1 = id(9001), QV1 = id(9101), NODE1 = id(9201);

const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text, primary_market_id uuid, default_market_id uuid);
  create table public.markets(id uuid primary key, name text);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text);
  create table public.school_directory(id uuid primary key, institution_id uuid);
  create table public.student_profiles(id uuid primary key, user_id uuid unique, institution_id uuid, school_directory_id uuid, grade text, grade_code text, status text default 'active',
    archived_at timestamptz, erased_at timestamptz, created_at timestamptz default now());
  create table public.class_memberships(class_id uuid, student_user_id uuid, status text default 'active', joined_at timestamptz default now());
  create table public.student_level_history(student_id uuid, to_level text, promotion_status text default 'promoted', promoted_at timestamptz default now());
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
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${STAFF}','user','active'),('${GUARDIAN}','user','active');
  insert into public.institution_memberships values ('${SCHOOL_A}','${STAFF}','teacher','active');
`;

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const rpc = async <T = any>(sql: string, params: unknown[] = []) => Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const flag = async (key: string, on: boolean) => { await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };
const count = async (table: string) => (await q<{ n: number }>(`select count(*)::int n from quizbox_league.${table}`))[0].n;

type Row = { learner: string; source: string; ref: string; at: string; outcome: string; got: number; avail: number; q: string | null; qv: string | null; node: string | null; secs: number | null; ind: string; quality: string };
// The writer is internal, so it is called as the database owner, the way a future adapter's definer function would.
const add = async (o: Partial<Row> = {}) => {
  const r: Row = { learner: U(1), source: "PRACTICE", ref: "r-1", at: "2026-03-10T10:00:00Z", outcome: "CORRECT", got: 1, avail: 1, q: null, qv: null, node: null, secs: null, ind: "UNKNOWN", quality: "UNKNOWN", ...o };
  return (await q("select quizbox_league.ledger_append($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as r", [r.learner, r.source, r.ref, r.at, r.outcome, r.got, r.avail, r.q, r.qv, r.node, r.secs, r.ind, r.quality]))[0].r;
};
const ledger = async (ref: string) => (await q<any>("select l.*, l.occurred_at::text oc from quizbox_league.evidence_ledger l where source_ref=$1", [ref]))[0];
const idOf = async (ref: string) => (await ledger(ref)).id as string;
const enrolment = (learner: string, school: string | null, level: string, from: string, to: string | null) => q(
  `insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, valid_to, verification, source, end_reason)
   values ($1,$2,$3,$4,$5,$6,$7,'ADMIN',$8)`, [learner, GH, school, level, from, to, school ? "VERIFIED" : "SELF_DECLARED", to ? "PROMOTION" : null]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(FOUNDATION)); await db.exec(read(BACKFILL)); await db.exec(read(SYNC));
  await db.exec(read(MIGRATION));
  for (let n = 1; n <= 7; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  // Learner 1: B7 at School A until 2026-09-01, then B8. Learner 3: B7 at School B. Learner 2 has no enrolment.
  await enrolment(U(1), SCHOOL_A, "B7", "2026-01-05", "2026-09-01");
  await enrolment(U(1), SCHOOL_A, "B8", "2026-09-01", null);
  await enrolment(U(3), SCHOOL_B, "B7", "2026-01-05", null);
  await q("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2025/2026',2,'2026-01-05','2026-04-10'),($1,'2026/2027',1,'2026-09-01','2026-12-15')", [GH]);
  await q("insert into public.account_relationships(source_user_id, target_user_id, status, can_view_progress, consent_status) values ($1,$2,'active',true,'granted')", [GUARDIAN, U(1)]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("starts off, and writes nothing and returns null while either flag is off", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_evidence_ledger'"))[0].value).toBe(false);
    expect(await add({ ref: "off-1" })).toBeNull();
    await flag("flags.league_evidence_ledger", true);                 // the ledger flag alone is not enough
    expect(await add({ ref: "off-2" })).toBeNull();
    await flag("flags.league_evidence_ledger", false); await flag("flags.league_hierarchy", true);
    expect(await add({ ref: "off-3" })).toBeNull();
    expect(await count("evidence_ledger")).toBe(0);
  });
  it("refuses every public function with QB_FEATURE_DISABLED", async () => {
    await as(ADMIN);
    await err("select public.league_ledger_summary(null)", [], /QB_FEATURE_DISABLED/);
    await err("select public.league_evidence_for($1,10)", [U(1)], /QB_FEATURE_DISABLED/);
    await err("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','checked')", [U(1)], /QB_FEATURE_DISABLED/);
  });
  it("changes no existing League function: the Phase 01 functions behave as before with the ledger flag off", async () => {
    await as(ADMIN);
    expect(await rpc("select public.league_cohort_at($1, '2026-03-10')", [U(1)])).toMatchObject({ level_code: "B7" });
  });
  it("turns on: both flags together make the writer work", async () => {
    await flag("flags.league_evidence_ledger", true);
    expect(await add({ ref: "on-1" })).toMatchObject({ created: true });
  });
});

describe("what is stored", () => {
  it("stores the facts it was given, with unknown independence and quality by default", async () => {
    await add({ ref: "f-1", q: Q1, qv: QV1, node: NODE1, secs: 42, outcome: "INCORRECT", got: 0, avail: 1 });
    expect(await ledger("f-1")).toMatchObject({ learner_user_id: U(1), source: "PRACTICE", outcome: "INCORRECT", marks_awarded: "0", marks_available: "1", question_id: Q1, question_version_id: QV1,
      curriculum_node_id: NODE1, response_seconds: 42, independence: "UNKNOWN", evidence_quality: "UNKNOWN" });
  });
  it("accepts independence, quality and an unanswered question as stated, without deciding what they are worth", async () => {
    await add({ ref: "f-2", ind: "INDEPENDENT", quality: "CONTROLLED", source: "ASSIGNMENT" });
    await add({ ref: "f-3", outcome: "UNANSWERED", got: 0, avail: 1, ind: "ASSISTED", quality: "SELF_PACED" });
    expect(await ledger("f-2")).toMatchObject({ independence: "INDEPENDENT", evidence_quality: "CONTROLLED", source: "ASSIGNMENT" });
    expect(await ledger("f-3")).toMatchObject({ outcome: "UNANSWERED", independence: "ASSISTED" });
  });
  it("lets a question carry no version and no node, as history written before the ledger will", async () => {
    await add({ ref: "f-4" });
    expect(await ledger("f-4")).toMatchObject({ question_id: null, question_version_id: null, curriculum_node_id: null });
  });
  it("refuses impossible facts", async () => {
    await err("select quizbox_league.ledger_append($1,'LOTTERY','x','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','MAYBE',1,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',2,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',-1,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',0,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',1,1,null,null,null,-5)", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',1,1,null,null,null,null,'SOLO')", [U(1)], /check constraint/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x',null,'CORRECT',1,1)", [U(1)], /LG_LEDGER_INVALID/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','x','2026-03-10T10:00:00Z','CORRECT',1,1)", [id(999)], /foreign key/);
    expect(await q("select 1 from quizbox_league.evidence_ledger where source_ref='x'")).toHaveLength(0);
  });
});

describe("the enrolment snapshot", () => {
  it("copies the enrolment valid on the evidence date, not the one valid today", async () => {
    await add({ ref: "s-1", at: "2026-03-10T10:00:00Z" });
    await add({ ref: "s-2", at: "2026-10-01T10:00:00Z" });
    expect(await ledger("s-1")).toMatchObject({ institution_id: SCHOOL_A, level_code: "B7", market_id: GH, enrolment_verification: "VERIFIED" });
    expect(await ledger("s-2")).toMatchObject({ institution_id: SCHOOL_A, level_code: "B8", market_id: GH });
    expect((await ledger("s-1")).enrolment_id).not.toEqual((await ledger("s-2")).enrolment_id);
  });
  it("uses the academic period of the evidence date, and none outside a period", async () => {
    const p = async (ref: string) => (await ledger(ref)).period_id;
    expect(await p("s-1")).toBe((await q("select id from quizbox_league.academic_periods where term=2"))[0].id);
    expect(await p("s-2")).toBe((await q("select id from quizbox_league.academic_periods where term=1"))[0].id);
    await add({ ref: "s-3", at: "2026-08-15T10:00:00Z" });         // inside the B7 enrolment, between two periods
    expect(await ledger("s-3")).toMatchObject({ level_code: "B7", period_id: null });
  });
  it("takes the boundary day from the new enrolment, since an enrolment ends on the day the next begins", async () => {
    await add({ ref: "s-4", at: "2026-09-01T00:00:00Z" });
    await add({ ref: "s-5", at: "2026-08-31T23:59:59Z" });
    expect([(await ledger("s-4")).level_code, (await ledger("s-5")).level_code]).toEqual(["B8", "B7"]);
  });
  it("leaves the snapshot empty when the learner had no enrolment that day, and says so", async () => {
    expect(await add({ ref: "s-6", learner: U(2) })).toMatchObject({ created: true, has_snapshot: false });
    expect(await add({ ref: "s-7", at: "2025-12-01T10:00:00Z" })).toMatchObject({ has_snapshot: false });
    expect(await ledger("s-6")).toMatchObject({ enrolment_id: null, market_id: null, institution_id: null, level_code: null, enrolment_verification: null, period_id: null });
  });
  it("is never taken from the caller: the writer has no snapshot parameters", async () => {
    const args = (await q<{ a: string }>("select pg_get_function_arguments('quizbox_league.ledger_append(uuid,text,text,timestamptz,text,numeric,numeric,uuid,uuid,uuid,integer,text,text)'::regprocedure) a"))[0].a;
    expect(args).not.toMatch(/institution|level|enrolment|market|period|class/);
  });
});

describe("one row per source row", () => {
  it("writes a repeat of the same source row once and returns the existing row", async () => {
    const first = await add({ ref: "i-1" }), again = await add({ ref: "i-1" });
    expect(first).toMatchObject({ created: true });
    expect(again).toEqual({ id: first.id, created: false, has_snapshot: first.has_snapshot });
    expect((await q("select 1 from quizbox_league.evidence_ledger where source_ref='i-1'"))).toHaveLength(1);
  });
  it("treats the same reference from another source as a different row", async () => {
    expect(await add({ ref: "i-1", source: "CHALLENGE" })).toMatchObject({ created: true });
  });
  it("refuses a repeat that carries different facts, because a retry must never change history", async () => {
    await err("select quizbox_league.ledger_append($1,'PRACTICE','i-1','2026-03-10T10:00:00Z','INCORRECT',0,1)", [U(1)], /LG_LEDGER_CONFLICT/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','i-1','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(3)], /LG_LEDGER_CONFLICT/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','i-1','2026-03-11T10:00:00Z','CORRECT',1,1)", [U(1)], /LG_LEDGER_CONFLICT/);
    await err("select quizbox_league.ledger_append($1,'PRACTICE','i-1','2026-03-10T10:00:00Z','CORRECT',1,1,null,null,null,null,'INDEPENDENT')", [U(1)], /LG_LEDGER_CONFLICT/);
    expect(await ledger("i-1")).toMatchObject({ outcome: "CORRECT", independence: "UNKNOWN" });
  });
});

describe("append-only", () => {
  it("refuses to change or delete a ledger row, whoever asks", async () => {
    await err("update quizbox_league.evidence_ledger set outcome='CORRECT' where source_ref='f-1'", [], /LG_LEDGER_IMMUTABLE/);
    await err("update quizbox_league.evidence_ledger set learner_user_id=$1 where source_ref='f-1'", [U(3)], /LG_LEDGER_IMMUTABLE/);
    await err("delete from quizbox_league.evidence_ledger where source_ref='f-1'", [], /LG_LEDGER_IMMUTABLE/);
    await err("truncate quizbox_league.evidence_ledger, quizbox_league.evidence_status_events", [], /LG_LEDGER_IMMUTABLE/);
    await err("truncate quizbox_league.evidence_status_events", [], /LG_LEDGER_IMMUTABLE/);
    expect(await ledger("f-1")).toMatchObject({ outcome: "INCORRECT" });
  });
  it("refuses to change or delete a status event", async () => {
    await as(ADMIN);
    await rpc("select public.league_ledger_set_status($1,'FLAGGED','INELIGIBLE','looks copied')", [await idOf("f-2")]);
    await err("update quizbox_league.evidence_status_events set eligibility='ELIGIBLE'", [], /LG_LEDGER_IMMUTABLE/);
    await err("delete from quizbox_league.evidence_status_events", [], /LG_LEDGER_IMMUTABLE/);
    expect(await count("evidence_status_events")).toBe(1);
  });
});

describe("who can reach what", () => {
  it("keeps the tables and the writer away from every browser role", async () => {
    for (const user of [ADMIN, U(1), null]) {
      await as(user);
      await err("select * from quizbox_league.evidence_ledger", [], /permission denied/);
      await err("select * from quizbox_league.evidence_status_events", [], /permission denied/);
      await err("insert into quizbox_league.evidence_ledger(learner_user_id, source, source_ref, occurred_at, outcome, marks_awarded, marks_available) values ($1,'PRACTICE','z','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(1)], /permission denied/);
      await err("select quizbox_league.ledger_append($1,'PRACTICE','z','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(1)], /permission denied/);
    }
  });
  it("does not let an anonymous caller reach the public functions", async () => {
    await as(null);
    await err("select public.league_ledger_summary(null)", [], /permission denied/);
    await err("select public.league_evidence_for($1,10)", [U(1)], /permission denied/);
  });
});

describe("review status", () => {
  it("reads as unreviewed and pending until someone decides", async () => {
    await as(ADMIN);
    const rows = await rpc<any[]>("select public.league_evidence_for($1, 500)", [U(1)]);
    expect(rows.find((r) => r.source_ref === "f-1").status).toEqual({ integrity_status: "UNREVIEWED", eligibility: "PENDING", reason: null, set_at: null });
  });
  it("records each decision as a new event, uses the latest, and never edits the evidence row", async () => {
    await as(ADMIN);
    const ledgerId = await idOf("f-1"), before = await ledger("f-1");
    await rpc("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','checked by an administrator')", [ledgerId]);
    await rpc("select public.league_ledger_set_status($1,'FLAGGED','INELIGIBLE','timing looks automated')", [ledgerId]);
    expect(await q("select integrity_status, eligibility from quizbox_league.evidence_status_events where ledger_id=$1 order by seq", [ledgerId])).toEqual([
      { integrity_status: "CLEAR", eligibility: "ELIGIBLE" }, { integrity_status: "FLAGGED", eligibility: "INELIGIBLE" }]);
    const rows = await rpc<any[]>("select public.league_evidence_for($1, 500)", [U(1)]);
    expect(rows.find((r) => r.id === ledgerId).status).toMatchObject({ integrity_status: "FLAGGED", eligibility: "INELIGIBLE", reason: "timing looks automated" });
    expect(await ledger("f-1")).toEqual(before);
  });
  it("audits the decision, and refuses non-administrators, unknown rows, bad values and a missing reason", async () => {
    await as(ADMIN);
    const ledgerId = await idOf("f-1");
    const auditRows = await q<{ details: { integrity_status?: string; eligibility?: string } }>(
      "select details from public.audit_logs where action='league.ledger_set_status' and entity_id=$1",
      [ledgerId],
    );
    expect(auditRows).toContainEqual({ details: expect.objectContaining({ integrity_status: "FLAGGED", eligibility: "INELIGIBLE" }) });
    await err("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','fine')", [id(999)], /LG_LEDGER_NOT_FOUND/);
    await err("select public.league_ledger_set_status($1,'NICE','ELIGIBLE','fine')", [ledgerId], /check constraint/);
    await err("select public.league_ledger_set_status($1,'CLEAR','MAYBE','fine')", [ledgerId], /check constraint/);
    await err("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','  ')", [ledgerId], /check constraint/);
    for (const user of [STAFF, U(1), GUARDIAN]) { await as(user); await err("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','fine')", [ledgerId], /LG_NOT_AUTHORISED/); }
  });
});

describe("summary", () => {
  it("is for administrators only", async () => {
    for (const user of [STAFF, U(1), GUARDIAN]) { await as(user); await err("select public.league_ledger_summary(null)", [], /LG_NOT_AUTHORISED/); }
  });
  it("reconciles with the table: counts by source, outcome, independence, quality, snapshot and status", async () => {
    await as(ADMIN);
    const s = await rpc<any>("select public.league_ledger_summary(null)");
    const t = async (sql: string) => (await q(sql))[0];
    expect(s.rows).toBe((await t("select count(*)::int n from quizbox_league.evidence_ledger")).n);
    expect(s.learners).toBe((await t("select count(distinct learner_user_id)::int n from quizbox_league.evidence_ledger")).n);
    expect(s.with_snapshot + s.without_snapshot).toBe(s.rows);
    expect(s.with_snapshot).toBe((await t("select count(*)::int n from quizbox_league.evidence_ledger where enrolment_id is not null")).n);
    expect(s.with_question_version).toBe(1);
    expect(Object.values(s.by_source).reduce((a: number, b: any) => a + b, 0)).toBe(s.rows);
    expect(s.by_source).toMatchObject({ PRACTICE: expect.any(Number), ASSIGNMENT: 1, CHALLENGE: 1 });
    expect(s.by_outcome).toMatchObject({ UNANSWERED: 1 });
    expect(s.by_independence).toMatchObject({ INDEPENDENT: 1, ASSISTED: 1 });
    expect(s.by_quality).toMatchObject({ CONTROLLED: 1, SELF_PACED: 1 });
    expect(s.by_integrity).toMatchObject({ FLAGGED: 2 });
    expect(s.by_eligibility).toMatchObject({ INELIGIBLE: 2 });
    expect(Object.values(s.by_integrity).reduce((a: number, b: any) => a + b, 0)).toBe(s.rows);
    expect(s.first_at).toBeTruthy();
  });
  it("can be limited to a market, and a market with no evidence reads as empty", async () => {
    await as(ADMIN);
    const all = await rpc<any>("select public.league_ledger_summary(null)");
    expect((await rpc<any>("select public.league_ledger_summary($1)", [GH])).rows).toBe(all.with_snapshot);
    expect(await rpc<any>("select public.league_ledger_summary($1)", [id(4242)])).toMatchObject({ rows: 0, learners: 0, by_source: {} });
  });
  it("shows counts only: no learner, question or school identifier", async () => {
    await as(ADMIN);
    const text = JSON.stringify(await rpc<any>("select public.league_ledger_summary(null)"));
    for (const secret of [U(1), U(3), SCHOOL_A, Q1, QV1]) expect(text).not.toContain(secret);
  });
});

describe("a learner's evidence", () => {
  const mine = (learner: string, limit = 100) => rpc<any[]>("select public.league_evidence_for($1,$2)", [learner, limit]);
  it("is visible to the learner, an administrator and a guardian with consent, newest first", async () => {
    for (const user of [U(1), ADMIN, GUARDIAN]) {
      await as(user);
      const rows = await mine(U(1));
      expect(rows.length).toBeGreaterThan(5);
      expect(rows.every((r: any, i: number) => i === 0 || rows[i - 1].occurred_at >= r.occurred_at)).toBe(true);
      expect(rows[0]).toHaveProperty("independence");
    }
  });
  it("is empty for anyone else, including school staff and another learner", async () => {
    for (const user of [STAFF, U(3), U(2)]) { await as(user); expect(await mine(U(1))).toEqual([]); }
  });
  it("never shows a learner another learner's evidence", async () => {
    await as(U(3));
    expect(await mine(U(3))).toEqual([]);                    // learner 3 has no evidence yet
    await q("select quizbox_league.ledger_append($1,'PRACTICE','own-3','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(3)]);
    await as(U(3));
    const rows = await mine(U(3));
    expect(rows.map((r: any) => r.source_ref)).toEqual(["own-3"]);
    expect(rows[0].institution_id).toBe(SCHOOL_B);
  });
  it("refuses a guardian whose link has no consent or has expired", async () => {
    await q("update public.account_relationships set consent_status='pending'");
    await as(GUARDIAN); expect(await mine(U(1))).toEqual([]);
    await q("update public.account_relationships set consent_status='granted', valid_until=now() - interval '1 hour'");
    await as(GUARDIAN); expect(await mine(U(1))).toEqual([]);
    await q("update public.account_relationships set valid_until=null");
  });
  it("limits the page and refuses a bad limit", async () => {
    await as(U(1));
    expect(await mine(U(1), 2)).toHaveLength(2);
    for (const l of [0, 501, -1]) await err("select public.league_evidence_for($1,$2)", [U(1), l], /LG_LIMIT_INVALID/);
  });
  it("is read-only: reading writes nothing, not even an audit row", async () => {
    const before = { audit: (await q("select count(*)::int n from public.audit_logs"))[0].n, rows: await count("evidence_ledger") };
    await as(U(1)); await mine(U(1));
    expect({ audit: (await q("select count(*)::int n from public.audit_logs"))[0].n, rows: await count("evidence_ledger") }).toEqual(before);
  });
});

describe("the migration", () => {
  it("can be applied twice without error or duplicate data", async () => {
    const flags = async () => (await q("select count(*)::int n from public.platform_settings where key='flags.league_evidence_ledger'"))[0].n;
    const rows = await count("evidence_ledger");
    await db.exec(read(MIGRATION));
    expect(await flags()).toBe(1);
    expect(await count("evidence_ledger")).toBe(rows);
    await flag("flags.league_evidence_ledger", true);
  });
  it("adds no column, trigger or policy to the existing tables", async () => {
    expect((await q("select count(*)::int n from information_schema.columns where table_schema='public' and column_name ilike '%ledger%'"))[0].n).toBe(0);
    expect((await q(`select count(*)::int n from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_class c on c.oid=t.tgrelid join pg_namespace s on s.oid=c.relnamespace
                      where not t.tgisinternal and s.nspname='public' and p.proname in ('ledger_guard','status_event_guard','ledger_truncate_guard')`))[0].n).toBe(0);
    expect((await q("select count(*)::int n from pg_policies where schemaname='quizbox_league' and tablename like 'evidence%'"))[0].n).toBe(0);
  });
});

describe("removing a learner's account", () => {
  it("removes their evidence and its status history with it, and nothing else", async () => {
    await q("select quizbox_league.ledger_append($1,'PRACTICE','gone-1','2026-03-10T10:00:00Z','CORRECT',1,1)", [U(5)]);
    await enrolment(U(5), SCHOOL_A, "B7", "2026-01-05", null);
    await q("select quizbox_league.ledger_append($1,'PRACTICE','gone-2','2026-03-11T10:00:00Z','CORRECT',1,1)", [U(5)]);
    await as(ADMIN);
    await rpc("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','checked')", [await idOf("gone-2")]);
    const others = await count("evidence_ledger") - 2, events = await count("evidence_status_events") - 1;
    await q("delete from public.profiles where id=$1", [U(5)]);
    expect((await q("select 1 from quizbox_league.evidence_ledger where learner_user_id=$1", [U(5)]))).toHaveLength(0);
    expect(await count("evidence_ledger")).toBe(others);
    expect(await count("evidence_status_events")).toBe(events);
    expect((await q("select 1 from quizbox_league.learner_enrolments where learner_user_id=$1", [U(5)]))).toHaveLength(0);
  });
  it("still refuses a delete while the learner exists", async () => {
    await err("delete from quizbox_league.evidence_ledger where learner_user_id=$1", [U(1)], /LG_LEDGER_IMMUTABLE/);
  });
});

describe("rollback", () => {
  it("removes the ledger and its flag, leaves Phase 01 working, and the migration can be applied again", async () => {
    const fresh = new PGlite();
    try {
      await fresh.exec(base); await fresh.exec(read(FOUNDATION)); await fresh.exec(read(BACKFILL)); await fresh.exec(read(SYNC)); await fresh.exec(read(MIGRATION));
      await fresh.exec(read(ROLLBACK));
      const n = async (sql: string) => (await fresh.query<{ n: number }>(sql)).rows[0].n;
      expect(await n("select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(0);
      expect(await n("select count(*)::int n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where p.proname like 'league_ledger%' or p.proname like 'league_evidence%' or (s.nspname='quizbox_league' and p.proname like 'ledger%')")).toBe(0);
      expect(await n("select count(*)::int n from public.platform_settings where key='flags.league_evidence_ledger'")).toBe(0);
      expect(await n("select count(*)::int n from public.platform_settings where key='flags.league_hierarchy'")).toBe(1);
      expect(await n("select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename='learner_enrolments'")).toBe(1);
      await fresh.exec(read(MIGRATION));
      expect(await n("select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(2);
    } finally { await fresh.close(); }
  }, 60_000);
});
