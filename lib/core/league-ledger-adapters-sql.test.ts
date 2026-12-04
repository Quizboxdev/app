import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice B): evidence from the existing engines into the ledger. The Phase 01 migrations, the ledger migration (slice A) and the adapters migration are applied unchanged on isolated PostgreSQL.
// The League's own tables are real. The source tables (assignments, attempts, responses, question versions, challenge attempts and responses) are stand-ins with ONLY the columns the migration reads, so the real
// tables, their real constraints and a real learner's data are NOT proven here. The backfill has not been run on Preview or Production.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const MIGRATION = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const ROLLBACK = "supabase/rollback/league_ledger_adapters.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n), NODE = (n: number) => id(9200 + n), AS = (n: number) => id(7000 + n), AT = (n: number) => id(7100 + n), R = (n: number) => id(7200 + n);
const CQ = (n: number) => id(7300 + n), CA = (n: number) => id(7400 + n), QV1 = id(9101), QV2 = id(9102), QVB = id(9103);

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

const sources = `
  create type public.attempt_status as enum ('in_progress','submitted','expired');
  create table public.questions(id uuid primary key, curriculum_node_id uuid);
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create table public.assignments(id uuid primary key, mode text default 'ASSESSMENT');
  create table public.assignment_question_versions(id uuid primary key default gen_random_uuid(), assignment_id uuid, question_id uuid, question_version integer, marks numeric default 1);
  create table public.attempts(id uuid primary key, assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', score numeric);
  create table public.responses(id uuid primary key, attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, is_correct boolean, marks_awarded numeric default 0, response_seconds integer default 0, answered_at timestamptz default now());
  create table public.challenge_questions(id uuid primary key, source_question_id uuid);
  create table public.challenge_attempts(id uuid primary key, user_id uuid, submitted_at timestamptz, score integer, expired boolean default false);
  create table public.challenge_responses(attempt_id uuid, question_id uuid, chosen_index smallint, is_correct boolean not null);
`;

// The scenario. Learner 1: B7 at School A until 2026-09-01. Learner 2: no enrolment. Learner 3: B7 at School B.
//   Assignment 1 (ASSESSMENT), attempt 1 by learner 1, submitted:
//     R1 correct, 2 of 2 marks, 30 s, question 1 version 2        R2 incorrect, 0 s (unknown time), question 2 version 1
//     R3 left blank (no answer)                                    R4 marked correct but 0 marks        R5 5 marks for a 1-mark question
//   Assignment 2 (PRACTICE), attempt 2 by learner 2, submitted: R6 correct. Attempt 3 by learner 1 is still in progress: R7 must never count.
//   Challenge: attempt 1 by learner 3, submitted: correct, incorrect, and one with no answer chosen. Attempt 2 expired, attempt 3 not submitted: neither counts.
const seed = async () => {
  for (let n = 1; n <= 5; n++) await q("insert into public.questions values ($1,$2)", [Q(n), n === 5 ? null : NODE(n)]);
  await q("insert into public.question_versions values ($1,$2,1),($3,$2,2),($4,$5,1)", [QV1, Q(1), QV2, QVB, Q(2)]);
  await q("insert into public.assignments values ($1,'ASSESSMENT'),($2,'PRACTICE')", [AS(1), AS(2)]);
  await q("insert into public.assignment_question_versions(assignment_id, question_id, question_version, marks) values ($1,$2,2,2),($1,$3,1,1),($1,$4,1,1),($1,$5,1,1),($1,$6,1,1)", [AS(1), Q(1), Q(2), Q(3), Q(4), Q(5)]);
  await q("insert into public.attempts values ($1,$2,$3,'submitted',7),($4,$5,$6,'submitted',1),($7,$2,$3,'in_progress',null)", [AT(1), AS(1), U(1), AT(2), AS(2), U(2), AT(3)]);
  const resp = (n: number, attempt: number, asg: number, qn: number, sel: string | null, ok: boolean | null, marks: number, secs: number, at: string) =>
    q("insert into public.responses values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [R(n), AT(attempt), AS(asg), Q(qn), sel, ok, marks, secs, at]);
  await resp(1, 1, 1, 1, "A", true, 2, 30, "2026-03-10T10:00:00Z");
  await resp(2, 1, 1, 2, "B", false, 0, 0, "2026-03-10T10:01:00Z");
  await resp(3, 1, 1, 3, null, null, 0, 0, "2026-03-10T10:02:00Z");
  await resp(4, 1, 1, 4, "C", true, 0, 5, "2026-03-10T10:03:00Z");
  await resp(5, 1, 1, 5, "D", true, 5, 5, "2026-03-10T10:04:00Z");
  await resp(6, 2, 2, 1, "C", true, 1, 12, "2026-03-11T09:00:00Z");
  await resp(7, 3, 1, 1, "A", true, 2, 9, "2026-03-12T09:00:00Z");
  await q("insert into public.challenge_questions values ($1,$2),($3,null),($4,null)", [CQ(1), Q(1), CQ(2), CQ(3)]);
  await q("insert into public.challenge_attempts values ($1,$4,'2026-03-12T12:00:00Z',1,false),($2,$4,'2026-03-12T13:00:00Z',1,true),($3,$4,null,null,false)", [CA(1), CA(2), CA(3), U(3)]);
  await q("insert into public.challenge_responses values ($1,$2,0,true),($1,$3,1,false),($1,$4,null,false),($5,$2,0,true)", [CA(1), CQ(1), CQ(2), CQ(3), CA(2)]);
};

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
const ledgerRows = async () => (await q<{ n: number }>("select count(*)::int n from quizbox_league.evidence_ledger"))[0].n;
const row = async (ref: string) => (await q<any>("select * from quizbox_league.evidence_ledger where source_ref=$1", [ref]))[0];
const enrolment = (learner: string, school: string | null, level: string, from: string, to: string | null) => q(
  `insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, valid_to, verification, source, end_reason)
   values ($1,$2,$3,$4,$5,$6,$7,'ADMIN',$8)`, [learner, GH, school, level, from, to, school ? "VERIFIED" : "SELF_DECLARED", to ? "PROMOTION" : null]);
const sourceFingerprint = async () => (await q<{ f: string }>(`select md5(
  (select coalesce(string_agg(r::text, '|' order by id), '') from public.responses r) || (select coalesce(string_agg(a::text, '|' order by id), '') from public.attempts a) ||
  (select coalesce(string_agg(c::text, '|' order by attempt_id, question_id), '') from public.challenge_responses c) || (select coalesce(string_agg(c::text, '|' order by id), '') from public.challenge_attempts c)) f`))[0].f;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  await db.exec(read(FOUNDATION)); await db.exec(read(BACKFILL)); await db.exec(read(SYNC)); await db.exec(read(LEDGER)); await db.exec(read(MIGRATION));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await enrolment(U(1), SCHOOL_A, "B7", "2026-01-05", "2026-09-01");
  await enrolment(U(3), SCHOOL_B, "B7", "2026-01-05", null);
  await q("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2025/2026',2,'2026-01-05','2026-04-10')", [GH]);
  await seed();
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("refuses all three functions with QB_FEATURE_DISABLED and writes nothing", async () => {
    await as(ADMIN);
    await err("select public.league_ledger_backfill_preview()", [], /QB_FEATURE_DISABLED/);
    await err("select public.league_ledger_backfill_apply(true, 10)", [], /QB_FEATURE_DISABLED/);
    await err("select public.league_ledger_reconcile()", [], /QB_FEATURE_DISABLED/);
    await flag("flags.league_evidence_ledger", true);                // the ledger flag alone is not enough
    await err("select public.league_ledger_backfill_preview()", [], /QB_FEATURE_DISABLED/);
    expect(await ledgerRows()).toBe(0);
  });
  it("turns on with both flags", async () => {
    await flag("flags.league_hierarchy", true);
    await as(ADMIN);
    expect(await rpc("select public.league_ledger_backfill_preview()")).toHaveProperty("sources");
  });
});

describe("permissions", () => {
  it("only an administrator may call them; a browser cannot call the internal reader", async () => {
    for (const who of [U(1), STAFF, GUARDIAN]) {
      await as(who);
      await err("select public.league_ledger_backfill_preview()", [], /LG_NOT_AUTHORISED/);
      await err("select public.league_ledger_backfill_apply(true, 10)", [], /LG_NOT_AUTHORISED/);
      await err("select public.league_ledger_reconcile()", [], /LG_NOT_AUTHORISED/);
    }
    await as(null);
    await err("select public.league_ledger_backfill_preview()", [], /permission denied/);
    await as(ADMIN);
    await err("select * from quizbox_league.ledger_source_rows()", [], /permission denied/);
  });
});

describe("preview", () => {
  it("counts what would be written and why the rest is skipped, assignments first", async () => {
    await as(ADMIN);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    expect(p.sources.ASSIGNMENT).toMatchObject({
      source_rows: 6, already_in_ledger: 0, would_write: 3, skipped_unanswered: 1, skipped_inconsistent_marks: 2,
      would_have_snapshot: 2, would_have_question_version: 2, would_have_node: 3, would_have_response_time: 2, learners: 2, by_quality: { CONTROLLED: 2, SELF_PACED: 1 } });
  });
  it("counts challenge evidence, leaving out expired and unsubmitted attempts", async () => {
    await as(ADMIN);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    expect(p.sources.CHALLENGE).toMatchObject({ source_rows: 3, would_write: 2, skipped_unanswered: 1, would_have_snapshot: 2, would_have_question_version: 0, would_have_node: 1, learners: 1, by_quality: { COMPETITION: 2 } });
    expect(p.challenge_attempts_not_counted).toBe(2);
    expect(p.assignment_attempts_not_submitted).toBe(1);
  });
  it("is read-only", async () => {
    await as(ADMIN);
    const before = await sourceFingerprint();
    await rpc("select public.league_ledger_backfill_preview()");
    expect(await ledgerRows()).toBe(0);
    expect(await sourceFingerprint()).toBe(before);
  });
  it("returns counts only: no learner, question or answer appears", async () => {
    await as(ADMIN);
    const text = JSON.stringify(await rpc("select public.league_ledger_backfill_preview()"));
    for (const secret of [U(1), U(2), U(3), R(1), Q(1), AT(1), CA(1)]) expect(text).not.toContain(secret);
  });
});

describe("apply", () => {
  it("needs a confirmation and a sensible batch size", async () => {
    await as(ADMIN);
    await err("select public.league_ledger_backfill_apply(false, 10)", [], /LG_CONFIRMATION_REQUIRED/);
    await err("select public.league_ledger_backfill_apply(null, 10)", [], /LG_CONFIRMATION_REQUIRED/);
    await err("select public.league_ledger_backfill_apply(true, 0)", [], /LG_LIMIT_INVALID/);
    await err("select public.league_ledger_backfill_apply(true, 5001)", [], /LG_LIMIT_INVALID/);
    expect(await ledgerRows()).toBe(0);
  });
  it("writes in batches, oldest first, and leaves the source untouched", async () => {
    await as(ADMIN);
    const before = await sourceFingerprint();
    expect(await rpc("select public.league_ledger_backfill_apply(true, 2)")).toEqual({ written: 2, remaining: 3 });
    expect(await ledgerRows()).toBe(2);
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 3, remaining: 0 });
    expect(await ledgerRows()).toBe(5);
    expect(await sourceFingerprint()).toBe(before);
  });
  it("is idempotent: running it again writes nothing, and the preview then shows everything as already written", async () => {
    await as(ADMIN);
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 0, remaining: 0 });
    expect(await ledgerRows()).toBe(5);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    expect(p.sources.ASSIGNMENT).toMatchObject({ already_in_ledger: 3, would_write: 0 });
    expect(p.sources.CHALLENGE).toMatchObject({ already_in_ledger: 2, would_write: 0 });
  });
  it("writes the facts the rules say: quality, unknown independence, version, node, time and marks", async () => {
    const r1 = await row(R(1));
    expect(r1).toMatchObject({ learner_user_id: U(1), source: "ASSIGNMENT", outcome: "CORRECT", marks_awarded: "2", marks_available: "2", question_id: Q(1), question_version_id: QV2, curriculum_node_id: NODE(1),
      response_seconds: 30, independence: "UNKNOWN", evidence_quality: "CONTROLLED" });
    const r2 = await row(R(2));
    expect(r2).toMatchObject({ outcome: "INCORRECT", marks_awarded: "0", marks_available: "1", question_version_id: QVB, response_seconds: null, evidence_quality: "CONTROLLED" });
    expect(await row(R(6))).toMatchObject({ learner_user_id: U(2), evidence_quality: "SELF_PACED", question_version_id: null, marks_available: "1", response_seconds: 12 });
    const c = await row(`${CA(1)}:${CQ(1)}`);
    expect(c).toMatchObject({ learner_user_id: U(3), source: "CHALLENGE", outcome: "CORRECT", marks_awarded: "1", marks_available: "1", question_id: Q(1), question_version_id: null, curriculum_node_id: NODE(1),
      response_seconds: null, independence: "UNKNOWN", evidence_quality: "COMPETITION" });
    expect(await row(`${CA(1)}:${CQ(2)}`)).toMatchObject({ outcome: "INCORRECT", marks_awarded: "0", question_id: null, curriculum_node_id: null });
  });
  it("does not write an unanswered question, a row with inconsistent marks, an unsubmitted or expired attempt", async () => {
    for (const ref of [R(3), R(4), R(5), R(7), `${CA(1)}:${CQ(3)}`, `${CA(2)}:${CQ(1)}`]) expect(await row(ref)).toBeUndefined();
  });
  it("takes the snapshot from the enrolment on the evidence date, and none when the learner had no enrolment", async () => {
    expect(await row(R(1))).toMatchObject({ level_code: "B7", institution_id: SCHOOL_A, market_id: GH, enrolment_verification: "VERIFIED" });
    expect((await row(R(1))).period_id).not.toBeNull();
    expect(await row(R(6))).toMatchObject({ enrolment_id: null, level_code: null, institution_id: null });
    expect(await row(`${CA(1)}:${CQ(1)}`)).toMatchObject({ level_code: "B7", institution_id: SCHOOL_B });
  });
  it("records each batch in the audit log", async () => {
    const a = await q<any>("select details from public.audit_logs where action='league.ledger_backfill_apply' order by created_at, id");
    expect(a.length).toBe(3);
    expect(a.map((x) => x.details.written)).toEqual([2, 3, 0]);
  });
  it("lets the existing slice A functions read what was written", async () => {
    await as(ADMIN);
    const s = await rpc<any>("select public.league_ledger_summary(null)");
    expect(JSON.stringify(s)).toContain("ASSIGNMENT");
    await as(U(1));
    const mine = await rpc<any[]>("select public.league_evidence_for($1, 50)", [U(1)]);
    expect(mine.length).toBe(2);
  });
});

describe("reconcile", () => {
  it("agrees with the source straight after the apply", async () => {
    await as(ADMIN);
    const r = await rpc<any>("select public.league_ledger_reconcile()");
    expect(r.ASSIGNMENT).toEqual({ source_rows: 6, writable: 3, skipped: 3, ledger_rows: 3, missing_from_ledger: 0, differs_from_source: 0, ledger_without_source: 0, attempts_score_differs: 0, assignment_unrecorded_questions: 0 });
    expect(r.CHALLENGE).toEqual({ source_rows: 3, writable: 2, skipped: 1, ledger_rows: 2, missing_from_ledger: 0, differs_from_source: 0, ledger_without_source: 0, attempts_score_differs: 0 });
  });
  it("finds source rows edited later (outcome, marks), a source row deleted, a new row, and a score that disagrees, and changes none of the evidence", async () => {
    await q("update public.responses set is_correct=false where id=$1", [R(1)]);                           // outcome edited after it was written
    await q("update public.responses set marks_awarded=0 where id=$1", [R(6)]);                            // marks edited after it was written
    await q("delete from public.responses where id=$1", [R(2)]);                                           // deleted at the source
    await q("insert into public.responses values ($1,$2,$3,$4,'A',true,1,8,'2026-03-13T09:00:00Z')", [R(8), AT(2), AS(2), Q(2)]);     // new answer in a submitted attempt
    await q("update public.attempts set score=9 where id=$1", [AT(2)]);                                    // recorded score no longer equals the answers
    await q("update public.challenge_attempts set score=2 where id=$1", [CA(1)]);
    await as(ADMIN);
    const r = await rpc<any>("select public.league_ledger_reconcile()");
    expect(r.ASSIGNMENT).toMatchObject({ differs_from_source: 2, ledger_without_source: 1, missing_from_ledger: 1, attempts_score_differs: 1 });
    expect(r.CHALLENGE).toMatchObject({ attempts_score_differs: 1, differs_from_source: 0 });
    expect(await row(R(1))).toMatchObject({ outcome: "CORRECT", marks_awarded: "2" });                    // the ledger keeps what was true when it was written
    expect(await ledgerRows()).toBe(5);
  });
  it("then writes only the new row on the next apply, and never changes the one that differs", async () => {
    await as(ADMIN);
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 1, remaining: 0 });
    expect(await row(R(8))).toMatchObject({ learner_user_id: U(2), outcome: "CORRECT", evidence_quality: "SELF_PACED" });
    expect(await row(R(1))).toMatchObject({ outcome: "CORRECT" });
  });
  it("counts the questions an assignment asked that have no response row", async () => {
    await q("delete from public.responses where id in ($1,$2)", [R(4), R(5)]);
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_reconcile()")).ASSIGNMENT.assignment_unrecorded_questions).toBe(3);   // R2, R4, R5 are gone from attempt 1 (5 asked, 2 recorded)
  });
});

describe("rollback", () => {
  it("removes only the four functions, leaves the ledger and its evidence, and the migration applies again", async () => {
    const fresh = new PGlite();
    try {
      await fresh.exec(base); await fresh.exec(sources);
      for (const f of [FOUNDATION, BACKFILL, SYNC, LEDGER, MIGRATION]) await fresh.exec(read(f));
      await fresh.exec(read(ROLLBACK));
      const n = async (sql: string) => (await fresh.query<{ n: number }>(sql)).rows[0].n;
      expect(await n("select count(*)::int n from pg_proc where proname in ('league_ledger_backfill_preview','league_ledger_backfill_apply','league_ledger_reconcile','ledger_source_rows')")).toBe(0);
      expect(await n("select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(2);
      expect(await n("select count(*)::int n from pg_proc where proname in ('league_ledger_summary','league_evidence_for','ledger_append')")).toBe(3);
      await fresh.exec(read(MIGRATION));
      expect(await n("select count(*)::int n from pg_proc where proname in ('league_ledger_backfill_preview','league_ledger_backfill_apply','league_ledger_reconcile','ledger_source_rows')")).toBe(4);
    } finally { await fresh.close(); }
  }, 60_000);
});
