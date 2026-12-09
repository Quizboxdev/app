import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 10 slice C: the academic passport reader. The hierarchy and cabinet migrations are applied unchanged on isolated PostgreSQL.
// Accounts, schools, classes, markets and the quizbox_core helpers are stand-ins (as in league-hierarchy-sql.test.ts). The badge definition and award tables are
// STAND-INS with the columns the reader uses (no foreign keys); the real registry migration is checked by its own contract test. Integration with the real tables is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261209020000_league_academic_passport.sql";
const ROLLBACK = "supabase/rollback/league_academic_passport.sql";

const GH = id(1001);
const ADMIN = id(1), GUARDIAN = id(21), STRANGER = id(22), AMA = id(101), KOFI = id(102);
const SCHOOL_A = id(201), SCHOOL_B = id(202), CLASS_A7 = id(301), CLASS_B8 = id(302);
const P_OLD = id(401), P_NOW = id(402);
const DEF_CLASS = id(501), DEF_NAT = id(502);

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
const passport = async (learner: string) => (await db.query<{ c: any }>("select public.league_academic_passport($1) c", [learner])).rows[0].c;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const setFlag = (key: string, value: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(value)]);
const award = (n: number, recipient: string, def: string, status: string, material: string, rank: number, period: string | null, at: string) => q(
  `insert into quizbox_league.badge_awards(id, credential_id, recipient_user_id, definition_id, material, rank_band, exact_rank, rank_colours, championship_stars, achievement_category, level_code, subject_code, eligible_cohort, award_period_id, awarded_at, verification_status, revocation_reason)
   values ($1, $2, $3, $4, $5, 'ELITE', $6, '["RED","YELLOW","GREEN","BLUE"]'::jsonb, 0, 'Overall', 'B7', null, 25, $7, $8, $9, $10)`,
  [id(600 + n), "QB-" + String(n).padStart(20, "0"), recipient, def, material, rank, period, at, status, status === "REVOKED" ? "private administrative reason" : null]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(HIERARCHY));
  await db.exec(`
    create table quizbox_league.badge_definitions(id uuid primary key, definition_key text, label text, scope text);
    create table quizbox_league.badge_awards(id uuid primary key, credential_id text, recipient_user_id uuid, definition_id uuid, material text, rank_band text, exact_rank integer, rank_colours jsonb,
      championship_stars smallint, achievement_category text, level_code text, subject_code text, eligible_cohort integer, award_period_id uuid, awarded_at timestamptz, verification_status text, revocation_reason text);
    insert into quizbox_league.badge_definitions values ('${DEF_CLASS}','CLASS_BRONZE','Bronze Q-Badge','CLASS'),('${DEF_NAT}','NATIONAL_OVERALL_DIAMOND','National Overall Diamond Q-Badge','NATIONAL_OVERALL');
    insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values
      ('${P_OLD}','${GH}','2024/2025',1,current_date - 900,current_date - 800), ('${P_NOW}','${GH}','2026/2027',1,current_date - 30,current_date + 60);
  `);
  await db.exec(read(MIGRATION));
  await award(1, AMA, DEF_CLASS, "FINALIZED", "BRONZE", 12, P_OLD, "2025-02-01T10:00:00Z");
  await award(2, AMA, DEF_NAT, "FINALIZED", "DIAMOND", 2, P_NOW, "2026-12-01T10:00:00Z");
  await award(3, AMA, DEF_CLASS, "REVOKED", "BRONZE", 9, P_OLD, "2025-03-01T10:00:00Z");
  await award(4, AMA, DEF_CLASS, "SUPERSEDED", "BRONZE", 9, P_OLD, "2025-04-01T10:00:00Z");
  await award(5, KOFI, DEF_CLASS, "FINALIZED", "BRONZE", 30, null, "2026-11-01T10:00:00Z");
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("is refused until its own flag and both dependencies are on", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_academic_passport_v1'"))[0].value).toBe(false);
    await as(AMA);
    await err("select public.league_academic_passport($1)", [AMA], /QB_FEATURE_DISABLED/);
    await q("insert into public.platform_settings(key,value) values ('flags.league_badge_issuance','false'::jsonb)");
    await setFlag("flags.league_hierarchy", true);
    await setFlag("flags.league_academic_passport_v1", true);
    await as(AMA);
    await err("select public.league_academic_passport($1)", [AMA], /QB_FEATURE_DISABLED/);
    await setFlag("flags.league_badge_issuance", true);
  });
  it("gives browsers no table access, and no access without signing in", async () => {
    await as(AMA);
    await err("select * from quizbox_league.learner_enrolments", [], /permission denied/);
    await as(null);
    await err("select public.league_academic_passport($1)", [AMA], /permission denied/);
  });
});

describe("who can read a passport", () => {
  it("the learner reads their own; a stranger and another learner read nothing", async () => {
    await as(AMA);
    expect((await passport(AMA)).authorized).toBe(true);
    await as(STRANGER);
    expect(await passport(AMA)).toEqual({ authorized: false, levels: [], highest_by_scope: [], counts: null });
    await as(KOFI);
    expect((await passport(AMA)).authorized).toBe(false);
  });
  it("a consented guardian and an administrator can read it; pending consent is refused", async () => {
    await as(GUARDIAN);
    expect((await passport(AMA)).authorized).toBe(true);
    await as(ADMIN);
    expect((await passport(AMA)).authorized).toBe(true);
    await q("update public.account_relationships set consent_status = 'pending'");
    await as(GUARDIAN);
    expect((await passport(AMA)).authorized).toBe(false);
    await q("update public.account_relationships set consent_status = 'granted'");
  });
  it("refuses a missing learner", async () => {
    await as(AMA);
    await err("select public.league_academic_passport(null)", [], /LG_ARGUMENT_REQUIRED/);
  });
});

describe("what the passport shows", () => {
  it("is empty but valid for a learner with no history", async () => {
    await as(KOFI);
    const p = await passport(KOFI);
    expect(p.levels).toEqual([]);
    expect(p.counts).toEqual({ enrolments: 0, schools: 0, finalized_badges: 1 });
    expect(p.highest_by_scope).toHaveLength(1);
  });
  it("lists level and school history newest first and marks the current one", async () => {
    await as(ADMIN);
    await db.query("select public.league_enrol($1,$2,$3,'B7',null,current_date - 400,$4)", [AMA, SCHOOL_A, CLASS_A7, GH]);
    await db.query("select public.league_transfer($1,$2,$3,'B8',null,current_date - 200,$4)", [AMA, SCHOOL_B, CLASS_B8, GH]);
    await db.query("select public.league_promote($1,'B9',null,null,current_date - 10)", [AMA]);
    await as(AMA);
    const p = await passport(AMA);
    expect(p.levels.map((l: any) => [l.level_code, l.school, l.current, l.end_reason])).toEqual([["B9", "School B", true, null], ["B8", "School B", false, "PROMOTION"], ["B7", "School A", false, "TRANSFER"]]);
    expect(p.counts).toEqual({ enrolments: 3, schools: 2, finalized_badges: 2 });
  });
  it("shows the best finalized badge in each scope and never a revoked or superseded one", async () => {
    await as(AMA);
    const p = await passport(AMA);
    expect(p.highest_by_scope.map((h: any) => [h.scope, h.rank, h.material])).toEqual([["CLASS", 12, "BRONZE"], ["NATIONAL_OVERALL", 2, "DIAMOND"]]);
    expect(p.highest_by_scope[0].period).toEqual({ academic_year: "2024/2025", term: 1 });
  });
  it("returns only the contract keys and no staff, source, reason or other learner data", async () => {
    await as(AMA);
    const p = await passport(AMA);
    expect(Object.keys(p.levels[0]).sort()).toEqual(["current", "end_reason", "id", "level_code", "school", "section", "valid_from", "valid_to", "verification"]);
    expect(Object.keys(p.highest_by_scope[0]).sort()).toEqual(["awarded_at", "eligible_cohort", "label", "level_code", "material", "period", "rank", "scope", "subject_code"]);
    const text = JSON.stringify(p);
    expect(text).not.toContain("private administrative reason"); expect(text).not.toContain(KOFI); expect(text).not.toContain(ADMIN);
  });
});

describe("history persists and reading is harmless", () => {
  it("keeps every row after the school membership is removed, and a read writes nothing", async () => {
    await q("delete from public.institution_memberships where user_id=$1", [AMA]);
    await as(AMA);
    const auditBefore = (await q("select count(*)::int n from public.audit_logs"))[0].n;
    expect((await passport(AMA)).counts.enrolments).toBe(3);
    expect((await q("select count(*)::int n from public.audit_logs"))[0].n).toBe(auditBefore);
  });
});

describe("rollback", () => {
  it("removes the reader and the flag, and leaves the history and the awards", async () => {
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_academic_passport','require_academic_passport_on')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_academic_passport_v1'"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.learner_enrolments where learner_user_id=$1", [AMA]))[0].n).toBe(3);
    expect((await q("select count(*)::int n from quizbox_league.badge_awards"))[0].n).toBe(5);
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from pg_proc where proname = 'league_academic_passport'"))[0].n).toBe(1);
  });
});
