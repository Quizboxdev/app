import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 01 (slice A): hierarchy foundation. The migration is applied unchanged on isolated PostgreSQL.
// Accounts, schools, classes, markets, levels, market memberships, guardian links and the quizbox_core audit and flag helpers are stand-ins with the columns the migration uses
// (the migration chain does not create every table it depends on: see docs/academic-league/EXISTING_SYSTEM_AUDIT.md 4.4). Integration with the real definitions is NOT proven here.
const MIGRATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const ROLLBACK = "supabase/rollback/league_hierarchy_foundation.sql";

const GH = id(1001), NG = id(1002);
const ADMIN = id(1), STAFF_A = id(11), STAFF_B = id(12), GUARDIAN = id(21), STRANGER = id(22), GH_USER = id(23), NG_USER = id(24), PENDING = id(25);
const L1 = id(101), L2 = id(102), L3 = id(103), LX = id(104);          // L1 member of A; L2 member of B; L3 member of A and B; LX member of nobody
const SCHOOL_A = id(201), SCHOOL_B = id(202), SCHOOL_C = id(203), SCHOOL_D = id(204);
const CLASS_A7 = id(301), CLASS_A8 = id(302), CLASS_B7 = id(303);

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
  insert into public.profiles values ${[ADMIN, STAFF_A, STAFF_B, GUARDIAN, STRANGER, GH_USER, NG_USER, L1, L2, L3, LX].map((u) => `('${u}','${u === ADMIN ? "admin" : "user"}','active')`).join(",")}, ('${PENDING}','user','inactive');
  insert into public.markets values ('${GH}','Ghana'),('${NG}','Nigeria');
  insert into public.user_market_memberships values ('${GH_USER}','${GH}',true),('${NG_USER}','${NG}',true),('${STAFF_A}','${GH}',false);
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true),('SHS1',10,false);
  insert into public.institutions(id,name,region,district,verified_at) values
    ('${SCHOOL_A}','School A','Greater Accra','Ablekuma', now()), ('${SCHOOL_B}','School B','greater  accra','ABLEKUMA', now()),
    ('${SCHOOL_C}','School C','Ashanti','Kumasi Metro', now()), ('${SCHOOL_D}','School D',null,null, now());
  insert into public.institution_memberships values
    ('${SCHOOL_A}','${STAFF_A}','teacher','active'), ('${SCHOOL_B}','${STAFF_B}','teacher','active'),
    ('${SCHOOL_A}','${L1}','student','active'), ('${SCHOOL_B}','${L2}','student','active'), ('${SCHOOL_A}','${L3}','student','active'), ('${SCHOOL_B}','${L3}','student','active');
  insert into public.classes values ('${CLASS_A7}','${SCHOOL_A}','B7'),('${CLASS_A8}','${SCHOOL_A}','B8'),('${CLASS_B7}','${SCHOOL_B}','B7');
  insert into public.account_relationships values ('${GUARDIAN}','${L1}','active',true,'granted',now() - interval '1 day',null);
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
const publicShape = async () => (await q<{ s: string }>(`select string_agg(table_name || '.' || column_name || ':' || data_type, ',' order by table_name, column_name) s from information_schema.columns where table_schema = 'public'`))[0].s;
const policies = async () => (await q<{ s: string }>(`select coalesce(string_agg(tablename || '.' || policyname, ',' order by tablename, policyname), '') s from pg_policies where schemaname = 'public'`))[0].s;
const on = async () => { await q("update public.platform_settings set value='true'::jsonb where key='flags.league_hierarchy'"); };

let shapeBefore = "", policiesBefore = "";
beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  shapeBefore = await publicShape(); policiesBefore = await policies();
  await db.exec(read(MIGRATION));
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("leaves every existing table and policy untouched and refuses all calls until the flag is on", async () => {
    expect(await publicShape()).toBe(shapeBefore);
    expect(await policies()).toBe(policiesBefore);
    expect((await q("select value from public.platform_settings where key='flags.league_hierarchy'"))[0].value).toBe(false);
    await as(ADMIN);
    await err("select public.league_regions($1)", [GH], /QB_FEATURE_DISABLED/);
    await err("select public.league_enrol($1,$2,null,'B7')", [L1, SCHOOL_A], /QB_FEATURE_DISABLED/);
    await err("select public.league_cohort_at($1)", [L1], /QB_FEATURE_DISABLED/);
  });
  it("re-applies cleanly and gives browsers no table access", async () => {
    await q("select 1");
    await db.exec(read(MIGRATION));
    await on();
    await as(ADMIN);
    for (const t of ["regions", "districts", "institution_geo", "academic_periods", "learner_enrolments"]) await err(`select * from quizbox_league.${t}`, [], /permission denied/);
    await as(null);
    await err("select public.league_regions($1)", [GH], /permission denied/);
    await as(PENDING);
    await err("select public.league_regions($1)", [GH], /LG_NOT_AUTHORISED/);
  });
});

describe("markets, regions and districts", () => {
  it("lets only administrators create, and market members read their own market only", async () => {
    await as(GH_USER);
    await err("select public.league_region_create($1,'Greater Accra')", [GH], /LG_NOT_AUTHORISED/);
    await as(ADMIN);
    const accra = await rpc<any>("select public.league_region_create($1,'Greater Accra')", [GH]);
    expect(accra.key).toBe("greater-accra");
    const ng = await rpc<any>("select public.league_region_create($1,'Lagos')", [NG]);
    await rpc("select public.league_district_create($1,'Ablekuma North')", [accra.id]);
    await err("select public.league_region_create($1,'Greater  Accra')", [GH], /duplicate key/);
    await err("select public.league_district_create($1,'X')", [id(999)], /LG_REGION_NOT_FOUND/);
    await as(GH_USER);
    const list = await rpc<any[]>("select public.league_regions($1)", [GH]);
    expect(list.map((r) => r.key)).toEqual(["greater-accra"]);
    expect(list[0].districts.map((d: any) => d.key)).toEqual(["ablekuma-north"]);
    await err("select public.league_regions($1)", [NG], /LG_MARKET_FORBIDDEN/);
    await as(NG_USER);
    expect((await rpc<any[]>("select public.league_regions($1)", [NG])).map((r) => r.id)).toEqual([ng.id]);
    await err("select public.league_regions($1)", [GH], /LG_MARKET_FORBIDDEN/);
    await as(STRANGER);
    await err("select public.league_regions($1)", [GH], /LG_MARKET_FORBIDDEN/);
  });
  it("associates a school with its region and district, and rejects a district from another region", async () => {
    await as(ADMIN);
    const accra = (await rpc<any[]>("select public.league_regions($1)", [GH]))[0];
    await q("insert into quizbox_league.regions(market_id,key,name) values ($1,'ashanti','Ashanti')", [GH]);
    const ashanti = (await q<any>("select id from quizbox_league.regions where key='ashanti'"))[0].id;
    await as(ADMIN);
    await rpc("select public.league_geo_set($1,$2,$3)", [SCHOOL_A, accra.id, accra.districts[0].id]);
    await err("select public.league_geo_set($1,$2,$3)", [SCHOOL_C, ashanti, accra.districts[0].id], /LG_DISTRICT_NOT_IN_REGION/);
    await err("select public.league_geo_set($1,$2)", [id(998), accra.id], /LG_SCHOOL_NOT_FOUND/);
    await as(STAFF_A);
    await err("select public.league_geo_set($1,$2)", [SCHOOL_A, accra.id], /LG_NOT_AUTHORISED/);
    const row = (await q<any>("select g.market_id, g.source, r.key from quizbox_league.institution_geo g join quizbox_league.regions r on r.id=g.region_id where institution_id=$1", [SCHOOL_A]))[0];
    expect([row.market_id, row.source, row.key]).toEqual([GH, "ADMIN", "greater-accra"]);
  });
  it("maps free-text regions after an administrator reviews the preview, never overwrites a manual mapping, and is repeatable", async () => {
    await as(ADMIN);
    const preview = await rpc<any>("select public.league_geo_preview($1)", [GH]);
    expect(preview.schools_to_map).toBe(2);                 // B and C; A is mapped, D has no region text
    expect(preview.schools_without_region_text).toBe(1);
    expect(preview.regions.map((r: any) => [r.key, r.schools])).toEqual([["ashanti", 1], ["greater-accra", 1]]);
    await err("select public.league_geo_apply($1)", [GH], /LG_CONFIRMATION_REQUIRED/);
    await as(STAFF_A);
    await err("select public.league_geo_preview($1)", [GH], /LG_NOT_AUTHORISED/);
    await err("select public.league_geo_apply($1,true)", [GH], /LG_NOT_AUTHORISED/);
    await as(ADMIN);
    const done = await rpc<any>("select public.league_geo_apply($1,true)", [GH]);
    expect(done.schools_mapped).toBe(2);
    const b = (await q<any>("select r.key rk, d.key dk, g.source from quizbox_league.institution_geo g join quizbox_league.regions r on r.id=g.region_id left join quizbox_league.districts d on d.id=g.district_id where g.institution_id=$1", [SCHOOL_B]))[0];
    expect([b.rk, b.dk, b.source]).toEqual(["greater-accra", "ablekuma", "AUTO_TEXT"]);
    expect((await rpc<any>("select public.league_geo_apply($1,true)", [GH])).schools_mapped).toBe(0);
    expect((await q<any>("select source from quizbox_league.institution_geo where institution_id=$1", [SCHOOL_A]))[0].source).toBe("ADMIN");
    expect((await q<any>("select count(*)::int n from quizbox_league.regions where market_id=$1", [GH]))[0].n).toBe(2);
  });
});

describe("academic periods", () => {
  it("creates periods per market, refuses overlaps and keeps markets apart", async () => {
    await as(ADMIN);
    await rpc("select public.league_period_create($1,'2026/2027',1,'2026-09-07','2026-12-18')", [GH]);
    await rpc("select public.league_period_create($1,'2026/2027',2,'2027-01-11','2027-04-02')", [GH]);
    await rpc("select public.league_period_create($1,'2026/2027',1,'2026-09-01','2026-12-01')", [NG]);   // same dates in another market are fine
    await err("select public.league_period_create($1,'2026/2027',3,'2026-12-01','2027-02-01')", [GH], /LG_PERIOD_OVERLAP/);
    await err("select public.league_period_create($1,'2026/2027',1,'2027-05-01','2027-06-01')", [GH], /duplicate key/);
    await err("select public.league_period_create($1,'2026',1,'2027-05-01','2027-04-01')", [GH], /check constraint/);
    await as(GH_USER);
    expect((await rpc<any[]>("select public.league_periods($1)", [GH])).map((p) => p.term)).toEqual([1, 2]);
    await err("select public.league_periods($1)", [NG], /LG_MARKET_FORBIDDEN/);
    await err("select public.league_period_create($1,'2027/2028',1,'2027-09-01','2027-12-01')", [GH], /LG_NOT_AUTHORISED/);
  });
});

describe("enrolment", () => {
  it("lets verified school staff place their own student members, and nobody else", async () => {
    await as(STAFF_A);
    const e = await rpc<any>("select public.league_enrol($1,$2,$3,'B7','A','2026-09-07')", [L1, SCHOOL_A, CLASS_A7]);
    expect([e.verification, e.source, e.level_code, e.section, e.market_id]).toEqual(["VERIFIED", "SCHOOL_STAFF", "B7", "A", GH]);
    await err("select public.league_enrol($1,$2,null,'B7')", [LX, SCHOOL_A], /LG_LEARNER_NOT_MEMBER/);        // not a member of A
    await as(STAFF_B);
    await err("select public.league_enrol($1,$2,null,'B7')", [L3, SCHOOL_A], /LG_NOT_AUTHORISED/);          // staff of another school
    await as(L2);
    await err("select public.league_enrol($1,$2,null,'B7')", [L2, SCHOOL_B], /LG_NOT_AUTHORISED/);          // a learner cannot enrol themselves
    await as(GUARDIAN);
    await err("select public.league_enrol($1,$2,null,'B7')", [L1, SCHOOL_A], /LG_NOT_AUTHORISED/);
    await as(null);
    await err("select public.league_enrol($1,$2,null,'B7')", [L1, SCHOOL_A], /permission denied/);
  });
  it("checks the class belongs to the school and level, and the level exists", async () => {
    await as(STAFF_A);
    await err("select public.league_enrol($1,$2,$3,'B7')", [L3, SCHOOL_A, CLASS_B7], /LG_CLASS_NOT_IN_SCHOOL/);
    await err("select public.league_enrol($1,$2,$3,'B7')", [L3, SCHOOL_A, CLASS_A8], /LG_CLASS_LEVEL_MISMATCH/);
    await err("select public.league_enrol($1,$2,null,'B12')", [L3, SCHOOL_A], /LG_LEVEL_UNKNOWN/);
    await err("select public.league_enrol($1,$2,null,'SHS1')", [L3, SCHOOL_A], /LG_LEVEL_UNKNOWN/);        // inactive level
  });
  it("keeps one unambiguous cohort at any date: a second current enrolment is refused", async () => {
    await as(STAFF_A);
    await err("select public.league_enrol($1,$2,null,'B7',null,'2026-10-01')", [L1, SCHOOL_A], /LG_ENROLMENT_OVERLAP/);
  });
  it("lets administrators place a learner with no proven school, as self-declared, but never as a verified school", async () => {
    await as(ADMIN);
    const e = await rpc<any>("select public.league_enrol($1,null,null,'B7',null,'2026-09-07',$2)", [LX, GH]);
    expect([e.verification, e.institution_id, e.source]).toEqual(["SELF_DECLARED", null, "ADMIN"]);
    await err("select public.league_enrol($1,null,null,'B7',null,'2026-09-07')", [L2], /LG_MARKET_UNKNOWN/);
    await err("select public.league_enrol($1,null,null,'B7',null,'2026-09-07',$2,'VERIFIED')", [L2, GH], /check constraint/);
    await err("select public.league_enrol($1,$2,null,'B7',null,'2026-09-07',$3)", [L2, SCHOOL_C, NG], /LG_MARKET_MISMATCH/);
  });
  it("derives the market from the school's mapping and refuses when the school has none", async () => {
    await as(ADMIN);
    await err("select public.league_enrol($1,$2,null,'B7',null,'2026-09-07')", [L2, SCHOOL_D], /LG_MARKET_UNKNOWN/);      // school D has no region mapping, so no market
    const e = await rpc<any>("select public.league_enrol($1,$2,$3,'B7','B','2026-09-07')", [L2, SCHOOL_B, CLASS_B7]);
    expect(e.market_id).toBe(GH);
    expect(e.region.key).toBe("greater-accra");
    expect(e.district.key).toBe("ablekuma");
    expect(e.entered_period.term).toBe(1);
  });
});

describe("progression, transfer and history", () => {
  it("promotes to a later level in the same school, closing the old row and refusing a step back", async () => {
    await as(STAFF_B);
    await err("select public.league_promote($1,'B8')", [L1], /LG_NOT_AUTHORISED/);
    await as(STAFF_A);
    await err("select public.league_promote($1,'B7',null,null,'2027-09-06')", [L1], /LG_NOT_A_PROMOTION/);
    await err("select public.league_promote($1,'B9x',null,null,'2027-09-06')", [L1], /LG_LEVEL_UNKNOWN/);
    await err("select public.league_promote($1,'B8',null,null,'2026-09-07')", [L1], /LG_DATE_BEFORE_START/);
    const p = await rpc<any>("select public.league_promote($1,'B8','A',$2,'2027-09-06')", [L1, CLASS_A8]);
    expect([p.level_code, p.source, p.institution_id, p.verification]).toEqual(["B8", "PROMOTION", SCHOOL_A, "VERIFIED"]);
    const rows = await q<any>("select level_code, valid_from::text vf, valid_to::text vt, end_reason from quizbox_league.learner_enrolments where learner_user_id=$1 order by valid_from", [L1]);
    expect(rows).toEqual([{ level_code: "B7", vf: "2026-09-07", vt: "2027-09-06", end_reason: "PROMOTION" }, { level_code: "B8", vf: "2027-09-06", vt: null, end_reason: null }]);
    await as(L1);
    expect((await rpc<any>("select public.league_cohort_at($1,'2027-09-05')", [L1])).level_code).toBe("B7");
    expect((await rpc<any>("select public.league_cohort_at($1,'2027-09-06')", [L1])).level_code).toBe("B8");
    expect(await rpc<any>("select public.league_cohort_at($1,'2026-01-01')", [L1])).toBeNull();
  });
  it("keeps the old school's history with the old school when a learner transfers", async () => {
    await as(STAFF_A);
    await rpc("select public.league_enrol($1,$2,$3,'B7','A','2026-09-07')", [L3, SCHOOL_A, CLASS_A7]);
    await err("select public.league_transfer($1,$2,null,null,null,'2027-01-11')", [L3, SCHOOL_B], /LG_NOT_AUTHORISED/);   // the old school cannot push a learner out
    await as(STAFF_B);
    await err("select public.league_transfer($1,$2,null,null,null,'2027-10-01')", [L1, SCHOOL_B], /LG_LEARNER_NOT_MEMBER/);   // L1 is not a member of B, and the failed call changes nothing
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments where learner_user_id=$1 and valid_to is null", [L1]))[0].n).toBe(1);
    await as(STAFF_B);
    const t = await rpc<any>("select public.league_transfer($1,$2,$3,null,'C','2027-01-11')", [L3, SCHOOL_B, CLASS_B7]);
    expect([t.institution_id, t.level_code, t.source]).toEqual([SCHOOL_B, "B7", "TRANSFER"]);
    await err("select public.league_transfer($1,$2,null,null,null,'2027-02-01')", [L3, SCHOOL_B], /LG_SAME_SCHOOL/);
    expect(await rpc<any>("select public.league_cohort_at($1,'2027-01-10')", [L3])).toBeNull();                                                  // school B staff cannot see school A's row
    await as(L3);
    expect((await rpc<any>("select public.league_cohort_at($1,'2027-01-10')", [L3])).institution_id).toBe(SCHOOL_A);
    expect((await rpc<any>("select public.league_cohort_at($1,'2027-01-11')", [L3])).institution_id).toBe(SCHOOL_B);
    expect((await rpc<any[]>("select public.league_enrolment_history($1)", [L3])).map((r) => [r.institution_id, r.end_reason])).toEqual([[SCHOOL_A, "TRANSFER"], [SCHOOL_B, null]]);
  });
  it("shows each school only its own rows, a consented guardian everything, and a stranger nothing", async () => {
    await as(STAFF_A);
    expect((await rpc<any[]>("select public.league_enrolment_history($1)", [L3])).map((r) => r.institution_id)).toEqual([SCHOOL_A]);
    await as(STAFF_B);
    expect((await rpc<any[]>("select public.league_enrolment_history($1)", [L3])).map((r) => r.institution_id)).toEqual([SCHOOL_B]);
    expect(await rpc<any[]>("select public.league_enrolment_history($1)", [L1])).toEqual([]);
    await as(GUARDIAN);
    expect((await rpc<any[]>("select public.league_enrolment_history($1)", [L1])).map((r) => r.level_code)).toEqual(["B7", "B8"]);
    expect(await rpc<any[]>("select public.league_enrolment_history($1)", [L3])).toEqual([]);          // not their child
    await as(STRANGER);
    expect(await rpc<any[]>("select public.league_enrolment_history($1)", [L1])).toEqual([]);
    expect(await rpc<any>("select public.league_cohort_at($1,'2027-10-01')", [L1])).toBeNull();
    await as(ADMIN);
    expect((await rpc<any[]>("select public.league_enrolment_history($1)", [L3])).length).toBe(2);
    await q("update public.account_relationships set consent_status='withdrawn'");
    await as(GUARDIAN);
    expect(await rpc<any[]>("select public.league_enrolment_history($1)", [L1])).toEqual([]);          // consent withdrawn
    await q("update public.account_relationships set consent_status='granted'");
  });
  it("gives a cohort key and period for a date", async () => {
    await as(L1);
    const c = await rpc<any>("select public.league_cohort_at($1,'2026-10-01')", [L1]);
    expect(c.cohort_key).toBe(`${GH}:${SCHOOL_A}:B7:2026/2027-T1`);
    expect(c.region.key).toBe("greater-accra");
  });
  it("ends an enrolment with a valid reason only, and only for the right people", async () => {
    await as(STAFF_B);
    await err("select public.league_end_enrolment($1,'WITHDRAWN','2027-12-01')", [L1], /LG_NOT_AUTHORISED/);
    await as(STAFF_A);
    await err("select public.league_end_enrolment($1,'PROMOTION','2027-12-01')", [L1], /LG_REASON_INVALID/);
    const e = await rpc<any>("select public.league_end_enrolment($1,'WITHDRAWN','2027-12-01')", [L1]);
    expect([e.end_reason, e.valid_to]).toEqual(["WITHDRAWN", "2027-12-01"]);
    await err("select public.league_end_enrolment($1,'WITHDRAWN')", [L1], /LG_NO_CURRENT_ENROLMENT/);
    await as(L1);
    expect(await rpc<any>("select public.league_cohort_at($1,'2028-01-01')", [L1])).toBeNull();
  });
  it("never rewrites or deletes history, even for the database owner", async () => {
    await q("select 1");
    await err("update quizbox_league.learner_enrolments set institution_id=$1 where learner_user_id=$2", [SCHOOL_B, L3], /LG_HISTORY_IMMUTABLE/);
    await err("update quizbox_league.learner_enrolments set valid_to=null, end_reason=null where learner_user_id=$1 and valid_to is not null", [L3], /LG_HISTORY_IMMUTABLE/);
    await err("delete from quizbox_league.learner_enrolments where learner_user_id=$1", [L3], /LG_HISTORY_IMMUTABLE/);
  });
  it("records an audit entry for every change", async () => {
    const actions = (await q<any>("select distinct action from public.audit_logs where action like 'league.%' order by action")).map((r) => r.action);
    expect(actions).toEqual(["league.district_create", "league.end_enrolment", "league.enrol", "league.geo_apply", "league.geo_set", "league.period_create", "league.promote", "league.region_create", "league.transfer"]);
  });
});

describe("switched off again, and rollback", () => {
  it("refuses everything again when the flag is turned off, and keeps the data", async () => {
    await q("update public.platform_settings set value='false'::jsonb where key='flags.league_hierarchy'");
    await as(ADMIN);
    await err("select public.league_regions($1)", [GH], /QB_FEATURE_DISABLED/);
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBeGreaterThan(0);
  });
  it("rolls back to the original shape and can be applied again", async () => {
    await q("select 1");
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select count(*)::int n from pg_namespace where nspname='quizbox_league'"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'league\\_%'"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from public.platform_settings where key='flags.league_hierarchy'"))[0].n).toBe(0);
    expect(await publicShape()).toBe(shapeBefore);
    expect(await policies()).toBe(policiesBefore);
    await db.exec(read(MIGRATION));
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBe(0);
  });
});
