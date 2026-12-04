import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 01 (slice D): the two read functions behind the school-staff screens. Slices A, B and D are applied unchanged on isolated PostgreSQL.
// Accounts, schools, classes and levels are stand-ins with only the columns the migrations read, so the real tables are NOT exercised.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const MIGRATION = "supabase/migrations/20261204130000_league_school_roster.sql";
const ROLLBACK = "supabase/rollback/league_school_roster.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF_A = id(11), STAFF_B = id(12), OUTSIDER = id(13), STAFF_UNVERIFIED = id(14);
const SCHOOL_A = id(201), SCHOOL_B = id(202), SCHOOL_U = id(203);
const CLASS_A7 = id(301), CLASS_A_OLD = id(302), CLASS_B7 = id(303);
const AMA = id(501), KOFI = id(502), ESI = id(503), YAW = id(504), NONAME = id(505), STRANGER = id(506);

const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text, full_name text, primary_market_id uuid, default_market_id uuid);
  create table public.markets(id uuid primary key, name text);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true, label text);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text, class_name text, status text default 'active');
  create table public.school_directory(id uuid primary key, institution_id uuid);
  create table public.student_profiles(id uuid primary key default gen_random_uuid(), user_id uuid unique, institution_id uuid, school_directory_id uuid, grade text, grade_code text, status text default 'active',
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
  create function quizbox_core.relationship_allows(p_source uuid,p_target uuid,p_perm text) returns boolean language sql stable security definer set search_path='' as $$ select false $$;
  create function public.qb_challenge_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('admin','owner') and p.status='active') $$;
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true,'JHS 1'),('B8',8,true,'JHS 2'),('B9',9,true,'JHS 3'),('JHS0',6,false,'Retired level');
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Greater Accra','Ablekuma',now()),('${SCHOOL_U}','Unverified School',null,null,null);
  insert into public.classes values ('${CLASS_A7}','${SCHOOL_A}','B7','7 Gold','active'),('${CLASS_A_OLD}','${SCHOOL_A}','B8','8 Closed','archived'),('${CLASS_B7}','${SCHOOL_B}','B7','7 Other','active');
  insert into public.profiles(id, role, status, full_name) values ('${ADMIN}','admin','active','Admin'),('${STAFF_A}','user','active','Staff A'),('${STAFF_B}','user','active','Staff B'),('${OUTSIDER}','user','active','Outsider'),
    ('${STAFF_UNVERIFIED}','user','active','Staff U'),('${AMA}','user','active','Ama'),('${KOFI}','user','active','Kofi'),('${ESI}','user','active','Esi'),('${YAW}','user','active','Yaw'),('${NONAME}','user','active',null),('${STRANGER}','user','active','Stranger');
  insert into public.institution_memberships values ('${SCHOOL_A}','${STAFF_A}','teacher','active'),('${SCHOOL_B}','${STAFF_B}','admin','active'),('${SCHOOL_U}','${STAFF_UNVERIFIED}','teacher','active'),
    ('${SCHOOL_A}','${AMA}','student','active'),('${SCHOOL_A}','${KOFI}','student','active'),('${SCHOOL_A}','${ESI}','student','active'),('${SCHOOL_A}','${YAW}','student','inactive'),('${SCHOOL_A}','${NONAME}','student','active');
  insert into public.student_profiles(user_id, institution_id, grade_code) values ('${KOFI}','${SCHOOL_A}','B8');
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
const flag = async (on: boolean) => { await q("update public.platform_settings set value=$1::jsonb where key='flags.league_hierarchy'", [on ? "true" : "false"]); };
const roster = (school: string, limit = 200, offset = 0) => rpc("select public.league_school_roster($1,$2,$3)", [school, limit, offset]);
const names = (r: any) => r.learners.map((l: any) => l.name);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(FOUNDATION));
  await db.exec(read(BACKFILL));
  await db.exec(read(MIGRATION));
  await flag(true);
  await as(ADMIN);
  await rpc("select public.league_geo_apply($1,true)", [GH]);
  // Ama: enrolled at A (verified). Esi: a member of A who is enrolled at B. Yaw: enrolled at A but no longer an active member.
  await rpc("select public.league_enrol($1,$2,$3,'B7','Blue','2026-01-05')", [AMA, SCHOOL_A, CLASS_A7]);
  await rpc("select public.league_enrol($1,$2,null,'B7',null,'2026-01-05')", [ESI, SCHOOL_B]);
  await rpc("select public.league_enrol($1,$2,null,'B8',null,'2026-01-05')", [YAW, SCHOOL_A]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off and not allowed", () => {
  it("refuses every call while the flag is off", async () => {
    await flag(false); await as(STAFF_A);
    await err("select public.league_school_roster($1)", [SCHOOL_A], /QB_FEATURE_DISABLED/);
    await err("select public.league_my_schools()", [], /QB_FEATURE_DISABLED/);
    await flag(true);
  });
  it("refuses a person who is not staff of the school, and staff of a school that is not verified", async () => {
    for (const who of [OUTSIDER, AMA, STAFF_B, STAFF_UNVERIFIED]) { await as(who); await err("select public.league_school_roster($1)", [SCHOOL_A], /LG_NOT_AUTHORISED/); }
    await as(STAFF_UNVERIFIED); await err("select public.league_school_roster($1)", [SCHOOL_U], /LG_NOT_AUTHORISED/);
  });
  it("does not say whether a school exists to someone who may not read it, and refuses a missing school for an administrator", async () => {
    await as(OUTSIDER); await err("select public.league_school_roster($1)", [id(999)], /LG_NOT_AUTHORISED/);
    await err("select public.league_school_roster(null)", [], /LG_NOT_AUTHORISED/);
    await as(ADMIN); await err("select public.league_school_roster($1)", [id(999)], /LG_SCHOOL_NOT_FOUND/);
  });
  it("is not callable without signing in", async () => {
    await as(null);
    await err("select public.league_school_roster($1)", [SCHOOL_A], /permission denied/);
    await err("select public.league_my_schools()", [], /permission denied/);
  });
});

describe("the roster", () => {
  it("lists active student members and anyone enrolled at the school, in name order, with counts for the whole school", async () => {
    await as(STAFF_A);
    const r = await roster(SCHOOL_A);
    expect(r.school).toMatchObject({ id: SCHOOL_A, name: "School A", market_id: GH });
    expect(names(r)).toEqual(["Ama", "Esi", "Kofi", "Unnamed learner", "Yaw"]);
    expect(r.counts).toEqual({ total: 5, enrolled: 2, not_enrolled: 2, elsewhere: 1 });
    expect(r.learners.map((l: any) => l.learner_user_id)).not.toContain(STRANGER);
  });
  it("shows an enrolment's level, section, class, how it is proven and when it began", async () => {
    await as(STAFF_A);
    const ama = (await roster(SCHOOL_A)).learners.find((l: any) => l.learner_user_id === AMA);
    expect(ama).toMatchObject({ status: "ENROLLED", is_member: true, suggested_level: null,
      enrolment: { level_code: "B7", section: "Blue", class_id: CLASS_A7, class_name: "7 Gold", verification: "VERIFIED", source: "ADMIN", valid_from: "2026-01-05" } });
  });
  it("shows a member who is enrolled at another school as elsewhere, with no detail of that school", async () => {
    await as(STAFF_A);
    const esi = (await roster(SCHOOL_A)).learners.find((l: any) => l.learner_user_id === ESI);
    expect(esi).toEqual({ learner_user_id: ESI, name: "Esi", is_member: true, status: "ELSEWHERE", enrolment: null, suggested_level: null });
  });
  it("shows someone who is enrolled here but is no longer a member, so staff can end it", async () => {
    await as(STAFF_A);
    expect((await roster(SCHOOL_A)).learners.find((l: any) => l.learner_user_id === YAW)).toMatchObject({ status: "ENROLLED", is_member: false, enrolment: { level_code: "B8" } });
  });
  it("suggests a level from the student profile for someone not yet enrolled, and nothing when there is none", async () => {
    await as(STAFF_A);
    const r = await roster(SCHOOL_A);
    expect(r.learners.find((l: any) => l.learner_user_id === KOFI)).toMatchObject({ status: "NOT_ENROLLED", suggested_level: "B8", enrolment: null });
    expect(r.learners.find((l: any) => l.learner_user_id === NONAME)).toMatchObject({ name: "Unnamed learner", status: "NOT_ENROLLED", suggested_level: null });
  });
  it("lists the school's active classes and the active levels, and never another school's classes", async () => {
    await as(STAFF_A);
    const r = await roster(SCHOOL_A);
    expect(r.classes).toEqual([{ id: CLASS_A7, name: "7 Gold", level_code: "B7" }]);
    expect(r.levels.map((l: any) => l.code)).toEqual(["B7", "B8", "B9"]);
    expect(r.levels[0]).toEqual({ code: "B7", label: "JHS 1", sequence_no: 7 });
  });
  it("pages the learners but counts the whole school, and refuses a bad page", async () => {
    await as(STAFF_A);
    const first = await roster(SCHOOL_A, 2, 0), second = await roster(SCHOOL_A, 2, 2), last = await roster(SCHOOL_A, 2, 4);
    expect([names(first), names(second), names(last)]).toEqual([["Ama", "Esi"], ["Kofi", "Unnamed learner"], ["Yaw"]]);
    expect(first.counts.total).toBe(5);
    expect((await roster(SCHOOL_A, 2, 50)).learners).toEqual([]);
    for (const [l, o] of [[0, 0], [501, 0], [10, -1]]) await err("select public.league_school_roster($1,$2,$3)", [SCHOOL_A, l, o], /LG_LIMIT_INVALID/);
  });
  it("lets an administrator read any school, and keeps staff of one school out of another's", async () => {
    await as(ADMIN);
    expect((await roster(SCHOOL_B)).learners.map((l: any) => l.name)).toEqual(["Esi"]);
    await as(STAFF_B);
    const b = await roster(SCHOOL_B);
    expect(b.learners).toHaveLength(1);
    expect(b.learners[0]).toMatchObject({ name: "Esi", status: "ENROLLED", is_member: false });
  });
  it("is read-only: nothing is written, not even an audit row", async () => {
    const before = { audit: (await q("select count(*)::int n from public.audit_logs"))[0].n, enrol: (await q("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n };
    await as(STAFF_A); await roster(SCHOOL_A); await rpc("select public.league_my_schools()");
    expect({ audit: (await q("select count(*)::int n from public.audit_logs"))[0].n, enrol: (await q("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n }).toEqual(before);
  });
});

describe("the schools a person can manage", () => {
  it("gives staff their own verified schools only", async () => {
    await as(STAFF_A);
    expect(await rpc("select public.league_my_schools()")).toEqual([{ id: SCHOOL_A, name: "School A", market_id: GH, is_staff: true }]);
    await as(STAFF_UNVERIFIED); expect(await rpc("select public.league_my_schools()")).toEqual([]);
    await as(OUTSIDER); expect(await rpc("select public.league_my_schools()")).toEqual([]);
  });
  it("gives an administrator every school already linked to a market, and marks which ones they are staff of", async () => {
    await as(ADMIN);
    const s = await rpc("select public.league_my_schools()");
    expect(s.map((x: any) => x.name)).toEqual(["School A", "School B"]);
    expect(s.every((x: any) => x.is_staff === false)).toBe(true);
  });
});

describe("the whole flow through the existing functions", () => {
  it("lets staff enrol a member, and the roster then shows them enrolled", async () => {
    await as(STAFF_A);
    await rpc("select public.league_enrol($1,$2,null,'B8',null)", [KOFI, SCHOOL_A]);
    const kofi = (await roster(SCHOOL_A)).learners.find((l: any) => l.learner_user_id === KOFI);
    expect(kofi).toMatchObject({ status: "ENROLLED", enrolment: { level_code: "B8", verification: "VERIFIED", source: "SCHOOL_STAFF" }, suggested_level: null });
    expect((await roster(SCHOOL_A)).counts).toMatchObject({ enrolled: 3, not_enrolled: 1 });
  });
  it("lets the receiving school's staff transfer a member who is elsewhere, and the learner moves between the two rosters", async () => {
    await as(STAFF_A);
    await rpc("select public.league_transfer($1,$2,null,null,null,null)", [ESI, SCHOOL_A]);
    expect((await roster(SCHOOL_A)).learners.find((l: any) => l.learner_user_id === ESI)).toMatchObject({ status: "ENROLLED", enrolment: { level_code: "B7" } });
    await as(STAFF_B);
    expect((await roster(SCHOOL_B)).learners).toEqual([]);
  });
});

describe("rollback", () => {
  it("removes both functions and changes no data", async () => {
    const rows = (await q("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n;
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_my_schools','league_school_roster')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBe(rows);
  });
  it("can be applied again", async () => {
    await db.exec(read(MIGRATION));
    await as(ADMIN);
    expect((await roster(SCHOOL_A)).school.name).toBe("School A");
  });
});
