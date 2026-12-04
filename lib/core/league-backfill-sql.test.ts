import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 01 (slice B): backfill of enrolments from existing student, class and level data.
// Both migrations are applied unchanged on isolated PostgreSQL. Accounts, schools, classes, student profiles, class memberships, level history and the school directory
// are stand-ins with only the columns the migration reads (the migration chain does not create every table: see docs/academic-league/EXISTING_SYSTEM_AUDIT.md 4.4).
// Whether the real tables behave the same on real data is NOT proven here; run league_backfill_preview on Preview first.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const ROLLBACK = "supabase/rollback/league_enrolment_backfill.sql";

const GH = id(1001), NG = id(1002), NONE = id(1003);
const ADMIN = id(1), STAFF_A = id(11);
const SCHOOL_A = id(201), SCHOOL_B = id(202), SCHOOL_C = id(203);
const CLASS_A7 = id(301), CLASS_A8 = id(302), CLASS_B7 = id(303), CLASS_A7_NEW = id(304);
const S = (n: number) => id(500 + n);          // learner n: profile id and user id
const SP = (n: number) => id(700 + n);         // learner n: student_profiles.id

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
  insert into public.markets values ('${GH}','Ghana'),('${NG}','Nigeria'),('${NONE}','Unused');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true),('SHS1',10,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Greater Accra','Ablekuma',now()),('${SCHOOL_C}','School C','Lagos','Ikeja',now());
  insert into public.classes values ('${CLASS_A7}','${SCHOOL_A}','B7'),('${CLASS_A8}','${SCHOOL_A}','B8'),('${CLASS_B7}','${SCHOOL_B}','B7'),('${CLASS_A7_NEW}','${SCHOOL_A}','B7');
`;

// Learners (profile defaults: active, market GH unless said otherwise). Dates are fixed so results do not depend on today.
//  1 school A, B8, class A8 joined 2026-09-10, promoted into B8 on 2026-09-01        -> school A, class A8, from 2026-09-01 (LEVEL_HISTORY)
//  2 no school id, directory link to school B, legacy grade B7, class B7 joined 2026-01-15 -> school B, class B7, from 2026-01-15 (CLASS_JOIN)
//  3 nothing but a lower-case grade code b9, profile created 2025-05-05            -> no school, B9, from 2025-05-05 (PROFILE_CREATED)
//  4 no school id, active class in school A (B7)                                    -> school taken from the class (SCHOOL_FROM_CLASS)
//  5 school A, active class belongs to school B                                      -> class dropped (CLASS_OTHER_SCHOOL)
//  6 school A, B8, class is a B7 class                                               -> class dropped (CLASS_LEVEL_MISMATCH)
//  7 school A, two active classes (older A7, newer A7_NEW)                           -> newer class, MULTIPLE_CLASSES
//  8 legacy grade B10                                                                -> SHS1
//  9 unknown grade X99                                                               -> skipped LEVEL_UNKNOWN
// 10 no market anywhere                                                              -> skipped MARKET_UNKNOWN
// 11 school A (mapped to GH) but profile market is NG                                -> skipped MARKET_CONFLICT
// 12 archived, 13 erased, 14 inactive                                                -> not considered
// 15 already enrolled by an administrator                                            -> untouched
// 16 no primary market, exactly one active market membership (NG)                    -> market NG
const learner = (n: number, p: { inst?: string; dir?: string; grade?: string; code?: string; status?: string; archived?: boolean; erased?: boolean; market?: string | null; created?: string }) => {
  const market = p.market === undefined ? GH : p.market;
  return `insert into public.profiles(id, role, status, primary_market_id) values ('${S(n)}','user','active',${market ? `'${market}'` : "null"});
    insert into public.student_profiles(id, user_id, institution_id, school_directory_id, grade, grade_code, status, archived_at, erased_at, created_at)
    values ('${SP(n)}','${S(n)}',${p.inst ? `'${p.inst}'` : "null"},${p.dir ? `'${p.dir}'` : "null"},${p.grade ? `'${p.grade}'` : "null"},${p.code ? `'${p.code}'` : "null"},'${p.status ?? "active"}',
      ${p.archived ? "now()" : "null"},${p.erased ? "now()" : "null"},'${p.created ?? "2026-02-02"}');`;
};
const seed = `
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${STAFF_A}','user','active');
  insert into public.institution_memberships values ('${SCHOOL_A}','${STAFF_A}','teacher','active'), ('${SCHOOL_A}','${S(15)}','student','active');
  insert into public.school_directory values ('${id(901)}','${SCHOOL_B}');
  ${learner(1, { inst: SCHOOL_A, code: "B8" })} ${learner(2, { dir: id(901), grade: "B7" })} ${learner(3, { code: "b9", created: "2025-05-05" })}
  ${learner(4, { grade: "B7" })} ${learner(5, { inst: SCHOOL_A, code: "B7" })} ${learner(6, { inst: SCHOOL_A, code: "B8" })} ${learner(7, { inst: SCHOOL_A, code: "B7" })}
  ${learner(8, { grade: "B10" })} ${learner(9, { code: "X99" })} ${learner(10, { code: "B7", market: null })} ${learner(11, { inst: SCHOOL_A, code: "B7", market: NG })}
  ${learner(12, { code: "B7", archived: true })} ${learner(13, { code: "B7", erased: true })} ${learner(14, { code: "B7", status: "inactive" })}
  ${learner(15, { inst: SCHOOL_A, code: "B7" })} ${learner(16, { code: "B7", market: null })}
  insert into public.user_market_memberships values ('${S(16)}','${NG}',true), ('${S(10)}','${GH}',false);
  insert into public.class_memberships(class_id, student_user_id, joined_at) values
    ('${CLASS_A8}','${S(1)}','2026-09-10'), ('${CLASS_B7}','${S(2)}','2026-01-15'), ('${CLASS_A7}','${S(4)}','2026-03-03'), ('${CLASS_B7}','${S(5)}','2026-03-03'),
    ('${CLASS_A7}','${S(6)}','2026-03-03'), ('${CLASS_A7}','${S(7)}','2026-01-01'), ('${CLASS_A7_NEW}','${S(7)}','2026-04-04');
  insert into public.student_level_history(student_id, to_level, promoted_at) values ('${SP(1)}','B8','2026-09-01'), ('${SP(1)}','B7','2025-09-01');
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
const on = async () => { await q("update public.platform_settings set value='true'::jsonb where key='flags.league_hierarchy'"); };
const row = async (n: number) => (await q<any>("select e.*, e.valid_from::text vf from quizbox_league.learner_enrolments e where learner_user_id=$1 order by e.valid_from", [S(n)]));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(FOUNDATION));
  await db.exec(read(MIGRATION));
  await db.exec(seed);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("access", () => {
  it("refuses everything while the flag is off, and afterwards to anyone who is not an administrator", async () => {
    await as(ADMIN);
    await err("select public.league_backfill_preview($1)", [GH], /QB_FEATURE_DISABLED/);
    await err("select public.league_backfill_apply($1,true)", [GH], /QB_FEATURE_DISABLED/);
    await err("select public.league_reconcile_report($1)", [GH], /QB_FEATURE_DISABLED/);
    await on();
    await as(STAFF_A);
    await err("select public.league_backfill_preview($1)", [GH], /LG_NOT_AUTHORISED/);
    await err("select public.league_backfill_apply($1,true)", [GH], /LG_NOT_AUTHORISED/);
    await err("select public.league_reconcile_report($1)", [GH], /LG_NOT_AUTHORISED/);
    await as(null);
    await err("select public.league_backfill_preview($1)", [GH], /permission denied/);
    await as(ADMIN);
    await err("select quizbox_league.profile_level('B7','B7')", [], /permission denied/);
    await err("select * from quizbox_league.backfill_plan()", [], /permission denied/);
  });
  it("needs a confirmation, a known market and a sensible batch size", async () => {
    await as(ADMIN);
    await err("select public.league_backfill_apply($1)", [GH], /LG_CONFIRMATION_REQUIRED/);
    await err("select public.league_backfill_apply($1,false)", [GH], /LG_CONFIRMATION_REQUIRED/);
    await err("select public.league_backfill_apply($1,true)", [id(9999)], /LG_MARKET_NOT_FOUND/);
    await err("select public.league_backfill_apply($1,true,0)", [GH], /LG_LIMIT_INVALID/);
    await err("select public.league_backfill_apply($1,true,5001)", [GH], /LG_LIMIT_INVALID/);
  });
});

describe("dry run", () => {
  it("changes nothing and reports what it would create, what it would skip and why", async () => {
    // The administrator maps the schools to Ghana first, and one learner is enrolled by hand before the backfill runs.
    await as(ADMIN);
    await rpc("select public.league_geo_apply($1,true)", [GH]);
    await rpc("select public.league_enrol($1,$2,null,'B7',null,'2026-01-01')", [S(15), SCHOOL_A]);
    const before = (await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n;
    const p = await rpc<any>("select public.league_backfill_preview($1)", [GH]);
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBe(before);
    expect(p.would_create).toBe(8);                                   // learners 1-8 for Ghana
    expect(p.skipped).toEqual({ LEVEL_UNKNOWN: 1, MARKET_UNKNOWN: 1, MARKET_CONFLICT: 1 });
    expect(p.by_start_basis).toEqual({ LEVEL_HISTORY: 1, CLASS_JOIN: 3, PROFILE_CREATED: 4 });
    expect(p.by_flag).toMatchObject({ SCHOOL_FROM_CLASS: 1, CLASS_OTHER_SCHOOL: 1, CLASS_LEVEL_MISMATCH: 1, MULTIPLE_CLASSES: 1 });
    expect(p.with_class).toBe(4);                                     // learners 1, 2, 4, 7
    expect(p.not_yet_enrolled).toBe(11);
  });
});

describe("apply", () => {
  it("writes in batches, reports what is left, and never touches a learner who already has an enrolment", async () => {
    await as(ADMIN);
    const first = await rpc<any>("select public.league_backfill_apply($1,true,3)", [GH]);
    expect(first).toEqual({ created: 3, remaining: 5 });
    const second = await rpc<any>("select public.league_backfill_apply($1,true)", [GH]);
    expect(second).toEqual({ created: 5, remaining: 0 });
    expect(await rpc<any>("select public.league_backfill_apply($1,true)", [GH])).toEqual({ created: 0, remaining: 0 });
    const fifteen = await row(15);
    expect(fifteen).toHaveLength(1);
    expect(fifteen[0]).toMatchObject({ source: "ADMIN", verification: "VERIFIED" });
    const audit = await q<any>("select details from public.audit_logs where action='league.backfill_apply' order by created_at");
    expect(audit.map((a) => a.details.created).sort()).toEqual([0, 3, 5]);
  });
  it("places each learner from the most trustworthy data and marks every row as reconstructed", async () => {
    const one = (await row(1))[0];
    expect(one).toMatchObject({ institution_id: SCHOOL_A, class_id: CLASS_A8, level_code: "B8", vf: "2026-09-01", basis: "LEVEL_HISTORY", verification: "RECONSTRUCTED", source: "BACKFILL", market_id: GH });
    const two = (await row(2))[0];
    expect(two).toMatchObject({ institution_id: SCHOOL_B, class_id: CLASS_B7, level_code: "B7", vf: "2026-01-15", basis: "CLASS_JOIN" });
    const three = (await row(3))[0];
    expect(three).toMatchObject({ institution_id: null, class_id: null, level_code: "B9", vf: "2025-05-05", basis: "PROFILE_CREATED", market_id: GH });
    expect((await row(4))[0]).toMatchObject({ institution_id: SCHOOL_A, class_id: CLASS_A7, level_code: "B7" });
    expect((await row(5))[0]).toMatchObject({ institution_id: SCHOOL_A, class_id: null });
    expect((await row(6))[0]).toMatchObject({ institution_id: SCHOOL_A, class_id: null, level_code: "B8" });
    expect((await row(7))[0]).toMatchObject({ class_id: CLASS_A7_NEW });
    expect((await row(8))[0]).toMatchObject({ level_code: "SHS1" });
    const all = await q<any>("select distinct verification, source from quizbox_league.learner_enrolments where source = 'BACKFILL'");
    expect(all).toEqual([{ verification: "RECONSTRUCTED", source: "BACKFILL" }]);
  });
  it("leaves out learners it cannot place without guessing, and learners who are archived, erased or inactive", async () => {
    for (const n of [9, 10, 11, 12, 13, 14]) expect(await row(n)).toHaveLength(0);
    const p = await rpc<any>("select public.league_backfill_preview($1)", [GH]);
    expect(p.would_create).toBe(0);
    expect(p.skipped).toEqual({ LEVEL_UNKNOWN: 1, MARKET_UNKNOWN: 1, MARKET_CONFLICT: 1 });
  });
  it("takes the market of a learner with no profile market from their only active market membership, and keeps markets apart", async () => {
    await as(ADMIN);
    const p = await rpc<any>("select public.league_backfill_preview($1)", [NG]);
    expect(p.would_create).toBe(1);
    expect(await rpc<any>("select public.league_backfill_apply($1,true)", [NONE])).toEqual({ created: 0, remaining: 0 });
    expect(await rpc<any>("select public.league_backfill_apply($1,true)", [NG])).toEqual({ created: 1, remaining: 0 });
    expect((await row(16))[0]).toMatchObject({ market_id: NG, institution_id: null, level_code: "B7" });
  });
});

describe("after the backfill", () => {
  it("keeps backfilled history immutable and lets a transfer close the backfilled row", async () => {
    await q("select 1");
    await expect(db.query("delete from quizbox_league.learner_enrolments where learner_user_id=$1", [S(1)])).rejects.toThrow(/LG_HISTORY_IMMUTABLE/);
    await expect(db.query("update quizbox_league.learner_enrolments set level_code='B9' where learner_user_id=$1", [S(1)])).rejects.toThrow(/LG_HISTORY_IMMUTABLE/);
    await as(ADMIN);
    const moved = await rpc<any>("select public.league_transfer($1,$2,null,null,null,'2026-10-01')", [S(1), SCHOOL_B]);
    expect(moved).toMatchObject({ institution_id: SCHOOL_B, source: "TRANSFER", basis: null });
    const history = await rpc<any[]>("select public.league_enrolment_history($1)", [S(1)]);
    expect(history.map((h) => [h.institution_id, h.source, h.basis, h.end_reason])).toEqual([[SCHOOL_A, "BACKFILL", "LEVEL_HISTORY", "TRANSFER"], [SCHOOL_B, "TRANSFER", null, null]]);
  });
  it("reports where the enrolment and the student profile disagree, without changing anything", async () => {
    await q("update public.student_profiles set grade_code='B9' where user_id=$1", [S(6)]);          // level now differs
    await q("update public.student_profiles set status='inactive' where user_id=$1", [S(3)]);        // enrolment outlives the profile
    await q("update public.student_profiles set institution_id=$1 where user_id=$2", [SCHOOL_B, S(7)]); // school differs
    await as(ADMIN);
    const r = await rpc<any>("select public.league_reconcile_report($1)", [GH]);
    expect(r.current_enrolments).toBe(9);                                                            // learners 1-8 and 15 (learner 1's current row is the transfer to school B)
    expect(r.counts).toEqual({ school_differs: 3, level_differs: 1, profile_inactive: 1 });
    expect(r.examples.level_differs).toEqual([S(6)]);
    expect(r.examples.profile_inactive).toEqual([S(3)]);
    expect(r.examples.school_differs).toEqual(expect.arrayContaining([S(1), S(4), S(7)]));
    expect((await rpc<any>("select public.league_reconcile_report($1)", [NG])).current_enrolments).toBe(1);
  });
});

describe("rollback", () => {
  it("removes the functions, keeps the backfilled history and the foundation working, and can be applied again", async () => {
    const rows = (await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n;
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select count(*)::int n from pg_proc where proname in ('league_backfill_preview','league_backfill_apply','league_reconcile_report','backfill_plan','profile_level')"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBe(rows);
    await as(ADMIN);
    const cohort = await rpc<any>("select public.league_cohort_at($1,'2026-09-15')", [S(2)]);
    expect(cohort).toMatchObject({ institution_id: SCHOOL_B, level_code: "B7" });
    expect(cohort).not.toHaveProperty("basis");
    await q("select 1");
    await db.exec(read(MIGRATION));
    await as(ADMIN);
    expect(await rpc<any>("select public.league_backfill_apply($1,true)", [GH])).toEqual({ created: 0, remaining: 0 });
    expect(await rpc<any>("select public.league_cohort_at($1,'2026-09-15')", [S(2)])).toHaveProperty("basis", "CLASS_JOIN");
  });
});
