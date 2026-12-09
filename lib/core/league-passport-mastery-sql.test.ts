import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 10 slice E: the passport's subject mastery history. The hierarchy migration is applied unchanged on isolated PostgreSQL.
// Accounts, schools, markets and the quizbox_core helpers are stand-ins (as in league-hierarchy-sql.test.ts). quizbox_league.index_results is a STAND-IN with the
// columns the reader uses (no foreign keys, no append-only trigger); the real table is checked by league-scoring-results-sql.test.ts. Integration with the real table is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261209030000_league_passport_mastery.sql";
const ROLLBACK = "supabase/rollback/league_passport_mastery.sql";

const GH = id(1001);
const ADMIN = id(1), GUARDIAN = id(21), STRANGER = id(22), AMA = id(101), KOFI = id(102);
const SCHOOL_A = id(201), SCHOOL_B = id(202), CLASS_A7 = id(301), CLASS_B8 = id(302);
const P_OLD = id(401), P_MID = id(402), P_NOW = id(403);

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
const mastery = async (learner: string) => (await db.query<{ c: any }>("select public.league_passport_mastery($1) c", [learner])).rows[0].c;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const setFlag = (key: string, value: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(value)]);
const subj = (title: string, weight: number, status: string, mastery: number | null, acc: number, cov: number, counted: number, required: number) =>
  ({ subject_node_id: id(900 + weight), title, weight, status, mastery, accuracy_pct: acc, coverage_pct: cov, counted_questions: counted, required_questions: required, topics: [{ secret: "topic detail" }], time: { total_seconds: 99 } });
const result = (n: number, learner: string, index: string, period: string, rev: number, status: string, value: number | null, at: string, subjects: unknown[]) => q(
  `insert into quizbox_league.index_results(id, learner_user_id, index_code, period_id, revision_no, status, value, computed_at, document, reason, input_fingerprint, content_hash, computed_by)
   values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,'fp-secret','hash-secret',$11)`,
  [id(700 + n), learner, index, period, rev, status, value, at, JSON.stringify({ subjects }), rev > 1 ? "private correction reason" : null, ADMIN]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(HIERARCHY));
  await db.exec(`
    create table quizbox_league.index_results(id uuid primary key, learner_user_id uuid, index_code text, period_id uuid, revision_no integer, status text, value numeric, computed_at timestamptz,
      document jsonb, reason text, input_fingerprint text, content_hash text, computed_by uuid);
    insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values
      ('${P_OLD}','${GH}','2024/2025',1,current_date - 900,current_date - 800), ('${P_MID}','${GH}','2025/2026',1,current_date - 400,current_date - 300), ('${P_NOW}','${GH}','2026/2027',1,current_date - 30,current_date + 60);
  `);
  await db.exec(read(MIGRATION));
  // P_OLD: revision 1 was corrected by revision 2; the later one is the current result.
  await result(1, AMA, "QMI", P_OLD, 1, "OFFICIAL", 60, "2025-03-01T10:00:00Z", [subj("Mathematics", 40, "OFFICIAL", 60, 60, 100, 20, 20)]);
  await result(2, AMA, "QMI", P_OLD, 2, "OFFICIAL", 72, "2025-03-05T10:00:00Z", [subj("Mathematics", 40, "OFFICIAL", 80, 80, 100, 20, 20), subj("Science", 30, "OFFICIAL", 64, 64, 100, 15, 15), subj("English", 30, "PROVISIONAL", null, 70, 60, 9, 15)]);
  await result(3, AMA, "QPI", P_OLD, 1, "OFFICIAL", 55, "2025-03-06T10:00:00Z", [subj("Practice only", 100, "OFFICIAL", 55, 55, 100, 10, 10)]);
  // P_MID: an official result was later replaced by a provisional one, so the period is not shown.
  await result(4, AMA, "QMI", P_MID, 1, "OFFICIAL", 70, "2026-03-01T10:00:00Z", [subj("Mathematics", 100, "OFFICIAL", 70, 70, 100, 20, 20)]);
  await result(5, AMA, "QMI", P_MID, 2, "PROVISIONAL", null, "2026-03-09T10:00:00Z", [subj("Mathematics", 100, "PROVISIONAL", null, 70, 50, 10, 20)]);
  // P_NOW is still running, so its official result is not shown yet.
  await result(6, AMA, "QMI", P_NOW, 1, "OFFICIAL", 88, "2026-12-01T10:00:00Z", [subj("Mathematics", 100, "OFFICIAL", 88, 88, 100, 20, 20)]);
  await result(7, KOFI, "QMI", P_OLD, 1, "OFFICIAL", 41, "2025-03-01T10:00:00Z", [subj("Mathematics", 100, "OFFICIAL", 41, 41, 100, 20, 20)]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("is refused until its own flag and both dependencies are on", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_passport_mastery_v1'"))[0].value).toBe(false);
    await as(AMA);
    await err("select public.league_passport_mastery($1)", [AMA], /QB_FEATURE_DISABLED/);
    await q("insert into public.platform_settings(key,value) values ('flags.league_scoring_results','false'::jsonb)");
    await setFlag("flags.league_hierarchy", true);
    await setFlag("flags.league_passport_mastery_v1", true);
    await as(AMA);
    await err("select public.league_passport_mastery($1)", [AMA], /QB_FEATURE_DISABLED/);
    await setFlag("flags.league_scoring_results", true);
  });
  it("gives browsers no table access, and no access without signing in", async () => {
    await as(AMA);
    await err("select * from quizbox_league.index_results", [], /permission denied/);
    await as(null);
    await err("select public.league_passport_mastery($1)", [AMA], /permission denied/);
  });
});

describe("who can read it", () => {
  it("the learner reads their own; a stranger and another learner read nothing", async () => {
    await as(AMA);
    expect((await mastery(AMA)).authorized).toBe(true);
    await as(STRANGER);
    expect(await mastery(AMA)).toEqual({ authorized: false, periods: [], counts: null });
    await as(KOFI);
    expect((await mastery(AMA)).authorized).toBe(false);
  });
  it("a consented guardian and an administrator can read it; pending consent is refused", async () => {
    await as(GUARDIAN);
    expect((await mastery(AMA)).authorized).toBe(true);
    await as(ADMIN);
    expect((await mastery(AMA)).authorized).toBe(true);
    await q("update public.account_relationships set consent_status = 'pending'");
    await as(GUARDIAN);
    expect((await mastery(AMA)).authorized).toBe(false);
    await q("update public.account_relationships set consent_status = 'granted'");
  });
  it("refuses a missing learner", async () => {
    await as(AMA);
    await err("select public.league_passport_mastery(null)", [], /LG_ARGUMENT_REQUIRED/);
  });
});

describe("what it shows", () => {
  it("shows only closed periods whose latest stored overall result is official", async () => {
    await as(AMA);
    const m = await mastery(AMA);
    expect(m.periods.map((p: any) => p.period)).toEqual([{ academic_year: "2024/2025", term: 1 }]);
    expect(m.counts).toEqual({ periods: 1, subjects: 3 });
  });
  it("uses the latest revision, ignores other indices, and orders subjects by weight, then title", async () => {
    await as(AMA);
    const p = (await mastery(AMA)).periods[0];
    expect(Number(p.qmi.value)).toBe(72);
    expect(p.subjects.map((s: any) => [s.title, s.status, s.mastery])).toEqual([["Mathematics", "OFFICIAL", 80], ["English", "PROVISIONAL", null], ["Science", "OFFICIAL", 64]]);
    expect(JSON.stringify(p)).not.toContain("Practice only");
  });
  it("returns only the contract keys and no policy, fingerprint, reason, topic, time or other learner data", async () => {
    await as(AMA);
    const m = await mastery(AMA);
    expect(Object.keys(m.periods[0]).sort()).toEqual(["period", "qmi", "subjects"]);
    expect(Object.keys(m.periods[0].qmi).sort()).toEqual(["computed_at", "value"]);
    expect(Object.keys(m.periods[0].subjects[0]).sort()).toEqual(["accuracy_pct", "counted_questions", "coverage_pct", "mastery", "required_questions", "status", "title", "weight"]);
    const text = JSON.stringify(m);
    for (const secret of ["fp-secret", "hash-secret", "private correction reason", "topic detail", "total_seconds", KOFI, ADMIN]) expect(text).not.toContain(secret);
  });
  it("is empty but valid for a learner with no closed official result, and a read writes nothing", async () => {
    await as(KOFI);
    const auditBefore = (await q("select count(*)::int n from public.audit_logs"))[0].n;
    const k = await mastery(KOFI);
    expect(k.periods).toHaveLength(1);
    await q("delete from quizbox_league.index_results where learner_user_id=$1", [KOFI]);
    await as(KOFI);
    expect(await mastery(KOFI)).toMatchObject({ authorized: true, periods: [], counts: { periods: 0, subjects: 0 } });
    expect((await q("select count(*)::int n from public.audit_logs"))[0].n).toBe(auditBefore);
  });
});

describe("rollback", () => {
  it("removes the reader and the flag, and leaves the stored results", async () => {
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_passport_mastery','require_passport_mastery_on')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_passport_mastery_v1'"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.index_results where learner_user_id=$1", [AMA]))[0].n).toBe(6);
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from pg_proc where proname = 'league_passport_mastery'"))[0].n).toBe(1);
  });
});
