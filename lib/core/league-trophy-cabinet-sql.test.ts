import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 10 slice A: the trophy cabinet reader. The hierarchy and cabinet migrations are applied unchanged on isolated PostgreSQL.
// Accounts, schools, classes, markets and the quizbox_core helpers are stand-ins (as in league-hierarchy-sql.test.ts). The badge definition and award tables are
// STAND-INS with the columns the reader uses (no foreign keys); the real registry migration is checked by its own contract test. Integration with the real tables is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261209010000_league_trophy_cabinet.sql";
const ROLLBACK = "supabase/rollback/league_trophy_cabinet.sql";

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
const cabinet = async (learner: string, limit = 200) => (await db.query<{ c: any }>("select public.league_trophy_cabinet($1,$2) c", [learner, limit])).rows[0].c;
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
    expect((await q("select value from public.platform_settings where key='flags.league_trophy_cabinet_v1'"))[0].value).toBe(false);
    await as(AMA);
    await err("select public.league_trophy_cabinet($1)", [AMA], /QB_FEATURE_DISABLED/);
    await q("insert into public.platform_settings(key,value) values ('flags.league_badge_issuance','false'::jsonb)");
    await setFlag("flags.league_hierarchy", true);
    await setFlag("flags.league_trophy_cabinet_v1", true);
    await as(AMA);
    await err("select public.league_trophy_cabinet($1)", [AMA], /QB_FEATURE_DISABLED/);
    await setFlag("flags.league_badge_issuance", true);
  });
  it("gives browsers no table access", async () => {
    await as(AMA);
    await err("select * from quizbox_league.badge_awards", [], /permission denied/);
    await as(null);
    await err("select public.league_trophy_cabinet($1)", [AMA], /permission denied/);
  });
});

describe("who can read a cabinet", () => {
  it("the learner reads their own; a stranger and another learner read nothing", async () => {
    await as(AMA);
    expect((await cabinet(AMA)).authorized).toBe(true);
    await as(STRANGER);
    expect(await cabinet(AMA)).toEqual({ authorized: false, trophies: [], counts: null });
    await as(KOFI);
    expect((await cabinet(AMA)).authorized).toBe(false);
  });
  it("a guardian with consented progress access and an administrator can read it", async () => {
    await as(GUARDIAN);
    expect((await cabinet(AMA)).counts.total).toBe(4);
    await as(ADMIN);
    expect((await cabinet(AMA)).counts.total).toBe(4);
    await q("update public.account_relationships set consent_status = 'pending'");
    await as(GUARDIAN);
    expect((await cabinet(AMA)).authorized).toBe(false);
    await q("update public.account_relationships set consent_status = 'granted'");
  });
  it("refuses a missing learner and an out-of-range limit", async () => {
    await as(AMA);
    await err("select public.league_trophy_cabinet(null)", [], /LG_ARGUMENT_REQUIRED/);
    await err("select public.league_trophy_cabinet($1, 0)", [AMA], /LG_LIMIT_INVALID/);
    await err("select public.league_trophy_cabinet($1, 501)", [AMA], /LG_LIMIT_INVALID/);
  });
});

describe("what the cabinet shows", () => {
  it("separates active titles from archived awards and keeps revoked and superseded ones labelled", async () => {
    await as(AMA);
    const c = await cabinet(AMA);
    expect(c.counts).toEqual({ total: 4, active: 1, archived: 1, revoked: 1, superseded: 1 });
    const byCredential = Object.fromEntries(c.trophies.map((t: any) => [t.credential_id, t.state]));
    expect(byCredential["QB-00000000000000000002"]).toBe("ACTIVE");
    expect(byCredential["QB-00000000000000000001"]).toBe("ARCHIVED");
    expect(byCredential["QB-00000000000000000003"]).toBe("REVOKED");
    expect(byCredential["QB-00000000000000000004"]).toBe("SUPERSEDED");
    expect(c.trophies.map((t: any) => t.credential_id)).toEqual(["QB-00000000000000000002", "QB-00000000000000000004", "QB-00000000000000000003", "QB-00000000000000000001"]);
  });
  it("an award without a period is active, and each learner sees only their own awards", async () => {
    await as(KOFI);
    const c = await cabinet(KOFI);
    expect(c.counts).toEqual({ total: 1, active: 1, archived: 0, revoked: 0, superseded: 0 });
    expect(c.trophies[0].period).toBeNull();
    expect(JSON.stringify(c)).not.toContain("QB-00000000000000000001");
  });
  it("never exposes the revocation reason, the recipient of other learners or any column outside the contract", async () => {
    await as(AMA);
    const text = JSON.stringify(await cabinet(AMA));
    expect(text).not.toContain("private administrative reason");
    expect(text).not.toContain(KOFI);
    const keys = Object.keys((await cabinet(AMA)).trophies[0]).sort();
    expect(keys).toEqual(["achievement_category", "awarded_at", "championship_stars", "credential_id", "definition_key", "eligible_cohort", "id", "label", "level_code", "material", "period", "rank", "rank_band", "rank_colours", "scope", "state", "subject_code"]);
  });
  it("honours the limit and keeps newest first", async () => {
    await as(AMA);
    const c = await cabinet(AMA, 2);
    expect(c.trophies).toHaveLength(2);
    expect(c.counts.total).toBe(2);
    expect(c.trophies[0].credential_id).toBe("QB-00000000000000000002");
  });
});

describe("history persists", () => {
  it("is unchanged after a transfer to another school and a promotion", async () => {
    await as(ADMIN);
    const before = JSON.stringify(await cabinet(AMA));
    await db.query("select public.league_enrol($1,$2,$3,'B7',null,current_date - 400,$4)", [AMA, SCHOOL_A, CLASS_A7, GH]);
    await db.query("select public.league_transfer($1,$2,$3,'B8',null,current_date - 200,$4)", [AMA, SCHOOL_B, CLASS_B8, GH]);
    await db.query("select public.league_promote($1,'B9',null,null,current_date - 10)", [AMA]);
    expect((await q("select count(*)::int n from quizbox_league.learner_enrolments where learner_user_id=$1", [AMA]))[0].n).toBe(3);
    expect(JSON.stringify(await cabinet(AMA))).toBe(before);
  });
  it("is unchanged when the school membership is removed, and a read changes nothing", async () => {
    await q("delete from public.institution_memberships where user_id=$1", [AMA]);
    await as(AMA);
    const auditBefore = (await q("select count(*)::int n from public.audit_logs"))[0].n;
    expect((await cabinet(AMA)).counts.total).toBe(4);
    expect((await q("select count(*)::int n from public.audit_logs"))[0].n).toBe(auditBefore);
    expect((await q("select count(*)::int n from quizbox_league.badge_awards"))[0].n).toBe(5);
  });
});

describe("rollback", () => {
  it("removes the reader and the flag, and leaves the awards", async () => {
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_trophy_cabinet','require_trophy_cabinet_on')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_trophy_cabinet_v1'"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.badge_awards"))[0].n).toBe(5);
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from pg_proc where proname = 'league_trophy_cabinet'"))[0].n).toBe(1);
  });
});
