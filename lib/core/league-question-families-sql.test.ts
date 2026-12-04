import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice E): question families and the repetition report. The Phase 01 migrations, the ledger (slice A) and this migration are applied unchanged on isolated PostgreSQL.
// public.questions is a STAND-IN with only the two columns the migration reads (id, duplicate_group_id), so the real question bank and its real duplicate groups are NOT proven here.
// Evidence is written through the ledger's own internal writer, exactly as the adapters do. The report has not been run on Preview or Production.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const MIGRATION = "supabase/migrations/20261204180000_league_question_families.sql";
const ROLLBACK = "supabase/rollback/league_question_families.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER];

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n);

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

const sources = `create table public.questions(id uuid primary key, duplicate_group_id text);`;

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
const ev = (learner: string, source: string, ref: string, question: string | null) => q(
  "select quizbox_league.ledger_append($1,$2,$3,'2026-03-10T10:00:00Z','CORRECT',1,1,$4,null,null,null,'UNKNOWN','CONTROLLED')", [learner, source, ref, question]);
const report = async () => { await as(ADMIN); const r = await rpc<any>("select public.league_ledger_family_report()"); await db.exec("reset role"); return r; };

// Questions 1 and 2 are copies of each other (group dup-a). Question 3 has no group. Question 4 is alone in group dup-b. Question 9 is not in the bank any more.
// Learner 1: question 1 in an assignment, question 2 in an assignment (an equivalent question), question 1 again in practice, question 3 twice.
// Learner 2: question 1 once, question 4 once, one challenge answer with no question, and an answer to the deleted question 9.
const seed = async () => {
  await q("insert into public.questions values ($1,'dup-a'),($2,'dup-a'),($3,null),($4,'dup-b')", [Q(1), Q(2), Q(3), Q(4)]);
  await ev(U(1), "ASSIGNMENT", "r1", Q(1)); await ev(U(1), "ASSIGNMENT", "r2", Q(2)); await ev(U(1), "PRACTICE", "r3", Q(1));
  await ev(U(1), "ASSIGNMENT", "r4", Q(3)); await ev(U(1), "ASSIGNMENT", "r5", Q(3));
  await ev(U(2), "ASSIGNMENT", "r6", Q(1)); await ev(U(2), "ASSIGNMENT", "r7", Q(4));
  await ev(U(2), "CHALLENGE", "r8", null); await ev(U(2), "ASSIGNMENT", "r9", Q(9));
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  for (const f of [...CHAIN, MIGRATION]) await db.exec(read(f));
  for (let n = 1; n <= 3; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("access", () => {
  it("is refused while the ledger flags are off", async () => {
    await as(ADMIN);
    await err("select public.league_ledger_family_report()", [], /QB_FEATURE_DISABLED/);
  });
  it("is for administrators only, and the view is private", async () => {
    await flag("flags.league_hierarchy", true); await flag("flags.league_evidence_ledger", true);
    for (const who of [U(1), STAFF, GUARDIAN]) { await as(who); await err("select public.league_ledger_family_report()", [], /LG_NOT_AUTHORISED/); }
    await as(null); await err("select public.league_ledger_family_report()", [], /permission denied/);
    await as(U(1)); await err("select * from quizbox_league.evidence_with_family", [], /permission denied/);
    await db.exec("reset role");
  });
  it("says nothing but zeros on an empty ledger", async () => {
    expect(await report()).toEqual({
      overall: { rows: 0, rows_without_question: 0, rows_question_missing: 0, rows_with_family: 0, distinct_questions: 0, distinct_families: 0, families_merging_questions: 0, repeat_rows: 0, repeat_rows_same_question: 0,
        repeat_rows_equivalent_only: 0, learners_with_repeats: 0, max_times_answered: 0 },
      times_answered: { "1": 0, "2": 0, "3_to_5": 0, "6_or_more": 0 }, by_source: {} });
  });
});

describe("families and repeats", () => {
  it("places each answer in its question's family, and leaves the ones that have no question or no bank entry unplaced", async () => {
    await seed();
    const rows = await q<any>("select l.source_ref, v.family_key from quizbox_league.evidence_with_family v join quizbox_league.evidence_ledger l on l.id = v.ledger_id order by l.source_ref");
    expect(Object.fromEntries(rows.map((r) => [r.source_ref, r.family_key]))).toEqual({
      r1: "dup-a", r2: "dup-a", r3: "dup-a", r4: `q:${Q(3)}`, r5: `q:${Q(3)}`, r6: "dup-a", r7: "dup-b", r8: null, r9: null });
  });
  it("counts the same question again and an equivalent question again, per learner, across sources", async () => {
    const r = await report();
    expect(r.overall).toEqual({ rows: 9, rows_without_question: 1, rows_question_missing: 1, rows_with_family: 7, distinct_questions: 4, distinct_families: 3, families_merging_questions: 1,
      repeat_rows: 3, repeat_rows_same_question: 2, repeat_rows_equivalent_only: 1, learners_with_repeats: 1, max_times_answered: 3 });
    expect(r.times_answered).toEqual({ "1": 2, "2": 1, "3_to_5": 1, "6_or_more": 0 });
  });
  it("breaks the rows down by source", async () => {
    const r = await report();
    expect(r.by_source).toEqual({
      ASSIGNMENT: { rows: 7, rows_without_question: 0, rows_question_missing: 1, rows_with_family: 6, distinct_questions: 4, distinct_families: 3 },
      PRACTICE: { rows: 1, rows_without_question: 0, rows_question_missing: 0, rows_with_family: 1, distinct_questions: 1, distinct_families: 1 },
      CHALLENGE: { rows: 1, rows_without_question: 1, rows_question_missing: 0, rows_with_family: 0, distinct_questions: 0, distinct_families: 0 } });
  });
  it("a duplicate found later is counted from then on, without touching the ledger", async () => {
    const before = await q<any>("select md5(string_agg(e::text, '|' order by id)) h from quizbox_league.evidence_ledger e");
    await q("update public.questions set duplicate_group_id = 'dup-a' where id=$1", [Q(3)]);
    const r = await report();
    expect(r.overall).toMatchObject({ distinct_families: 2, families_merging_questions: 1, repeat_rows: 4, repeat_rows_same_question: 2, repeat_rows_equivalent_only: 2, max_times_answered: 5 });
    expect(r.times_answered).toEqual({ "1": 2, "2": 0, "3_to_5": 1, "6_or_more": 0 });
    await q("update public.questions set duplicate_group_id = null where id=$1", [Q(3)]);
    expect(await q<any>("select md5(string_agg(e::text, '|' order by id)) h from quizbox_league.evidence_ledger e")).toEqual(before);
  });
  it("treats a blank group as no group: two questions with blank groups are two families, not one", async () => {
    await q("update public.questions set duplicate_group_id = '' where id=$1", [Q(3)]);
    await q("insert into public.questions values ($1,'')", [Q(5)]);
    await ev(U(3), "PRACTICE", "b1", Q(5));
    expect((await report()).overall).toMatchObject({ distinct_families: 4, repeat_rows: 3 });
    await q("update public.questions set duplicate_group_id = null where id=$1", [Q(3)]);
  });
  it("counts a learner who answers one family six times or more", async () => {
    for (let n = 1; n <= 6; n++) await ev(U(3), "PRACTICE", `m${n}`, Q(4));
    const r = await report();
    expect(r.times_answered["6_or_more"]).toBe(1);
    expect(r.overall).toMatchObject({ max_times_answered: 6, learners_with_repeats: 2 });
  });
  it("returns counts only: no learner or question identifier, and it changes nothing", async () => {
    const text = JSON.stringify(await report());
    for (const n of [1, 2, 3]) expect(text).not.toContain(U(n));
    for (const n of [1, 2, 3, 4, 9]) expect(text).not.toContain(Q(n));
    expect((await q<any>("select provolatile from pg_proc where proname='league_ledger_family_report'"))[0].provolatile).toBe("s");
  });
});

describe("migration and rollback", () => {
  const fresh = async (chain: string[], shape = sources) => { const d = new PGlite(); await d.exec(base); await d.exec(shape); for (const f of chain) await d.exec(read(f)); return d; };
  const n = async (d: PGlite, sql: string) => (await d.query<{ n: number }>(sql)).rows[0].n;
  it("can be applied twice", async () => {
    await db.exec(read(MIGRATION));
    expect(await n(db, "select count(*)::int n from pg_proc where proname='league_ledger_family_report'")).toBe(1);
  });
  it("refuses to install when the question bank lacks the grouping column, and says which", async () => {
    const d = await fresh(CHAIN, "create table public.questions(id uuid primary key);");
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*duplicate_group_id/);
      await d.exec("rollback");
      expect(await n(d, "select count(*)::int n from pg_views where viewname='evidence_with_family'")).toBe(0);
    } finally { await d.close(); }
  }, 60_000);
  it("is removed by the rollback and leaves the evidence and the question bank alone", async () => {
    const d = await fresh([...CHAIN, MIGRATION]);
    try {
      await d.exec("select set_config('request.jwt.claim.sub','',false)");
      await d.exec(`insert into public.questions values ('${Q(1)}','dup-a')`);
      await d.exec(read(ROLLBACK));
      expect(await n(d, "select count(*)::int n from pg_views where viewname='evidence_with_family'")).toBe(0);
      expect(await n(d, "select count(*)::int n from pg_proc where proname='league_ledger_family_report'")).toBe(0);
      expect(await n(d, "select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(2);
      expect(await n(d, "select count(*)::int n from public.questions")).toBe(1);
      await d.exec(read(MIGRATION));
      expect(await n(d, "select count(*)::int n from pg_views where viewname='evidence_with_family'")).toBe(1);
    } finally { await d.close(); }
  }, 60_000);
});
