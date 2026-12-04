import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 01 (slice C): enrolments follow class joins, level changes and school changes. All three League migrations are applied unchanged on isolated PostgreSQL.
// The tables the flows write (profiles, student profiles, class memberships, schools, classes) are stand-ins with only the columns the migrations read; the existing writer functions
// themselves are NOT run here, only the same kinds of writes they make. Real behaviour with the real functions is not proven.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const MIGRATION = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const ROLLBACK = "supabase/rollback/league_enrolment_sync.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const CLASS_A7 = id(301), CLASS_A8 = id(302), CLASS_B7 = id(303);
const U = (n: number) => id(500 + n);          // learner n: profile id and user id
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
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true),('SHS1',10,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Greater Accra','Ablekuma',now());
  insert into public.classes values ('${CLASS_A7}','${SCHOOL_A}','B7'),('${CLASS_A8}','${SCHOOL_A}','B8'),('${CLASS_B7}','${SCHOOL_B}','B7');
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${STAFF}','user','active');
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
const dates = async () => (await q<{ today: string; tomorrow: string }>("select current_date::text today, (current_date + 1)::text tomorrow"))[0];
const rows = async (n: number) => q<any>("select e.*, e.valid_from::text vf, e.valid_to::text vt from quizbox_league.learner_enrolments e where learner_user_id=$1 order by e.valid_from", [U(n)]);
const cur = async (n: number) => (await rows(n)).filter((r) => r.valid_to === null);

// An existing learner with a past-dated enrolment (as the backfill or an administrator would have made), so that a change takes effect today.
const learnerWithHistory = async (n: number, p: { inst?: string; code: string; member?: boolean; since?: string }) => {
  await q(`insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)`, [U(n), GH]);
  if (p.member) await q("insert into public.institution_memberships values ($1,$2,'student','active')", [p.inst, U(n)]);
  await flag("flags.league_enrolment_sync", false);      // created outside the sync, so that the first change is a real change
  await q("insert into public.student_profiles(id,user_id,institution_id,grade_code) values ($1,$2,$3,$4)", [SP(n), U(n), p.inst ?? null, p.code]);
  await as(ADMIN);
  await rpc("select public.league_enrol($1,$2,null,$3,null,$4)", [U(n), p.inst ?? null, p.code, p.since ?? "2026-01-01"]);
  await flag("flags.league_enrolment_sync", true);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(FOUNDATION));
  await db.exec(read(BACKFILL));
  await db.exec(read(MIGRATION));
  await flag("flags.league_hierarchy", true);
  await as(ADMIN);
  await rpc("select public.league_geo_apply($1,true)", [GH]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("does nothing to a new learner until its own flag is on, and the flag starts off", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_enrolment_sync'"))[0].value).toBe(false);
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(1), GH]);
    await q("insert into public.student_profiles(id,user_id,institution_id,grade_code) values ($1,$2,$3,'B7')", [SP(1), U(1), SCHOOL_A]);
    expect(await rows(1)).toHaveLength(0);
    await flag("flags.league_enrolment_sync", true);
    await flag("flags.league_hierarchy", false);     // sync also needs the hierarchy flag
    await q("update public.student_profiles set grade_code='B8' where user_id=$1", [U(1)]);
    expect(await rows(1)).toHaveLength(0);
    await flag("flags.league_hierarchy", true);
  });
});

describe("new learners", () => {
  it("gives a learner registered and placed in a class in one transaction a single enrolment, verified when the school holds them as a student", async () => {
    const { today } = await dates();
    await db.exec(`begin;
      insert into public.profiles(id, role, status, primary_market_id) values ('${U(2)}','user','active','${GH}');
      insert into public.institution_memberships values ('${SCHOOL_A}','${U(2)}','student','active');
      insert into public.student_profiles(id,user_id,institution_id,grade_code) values ('${SP(2)}','${U(2)}','${SCHOOL_A}','B7');
      insert into public.class_memberships(class_id, student_user_id) values ('${CLASS_A7}','${U(2)}');
    commit;`);
    const r = await rows(2);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ institution_id: SCHOOL_A, class_id: CLASS_A7, level_code: "B7", market_id: GH, verification: "VERIFIED", source: "SYNC", vf: today, valid_to: null });
  });
  it("marks the school as self-declared when the school does not hold the learner", async () => {
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(3), GH]);
    await q("insert into public.student_profiles(id,user_id,institution_id,grade_code) values ($1,$2,$3,'B7')", [SP(3), U(3), SCHOOL_B]);
    expect((await rows(3))[0]).toMatchObject({ institution_id: SCHOOL_B, verification: "SELF_DECLARED", source: "SYNC" });
  });
  it("leaves a learner the data cannot place without an enrolment, and does not fail the write", async () => {
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(4), GH]);
    await q("insert into public.student_profiles(id,user_id,institution_id,grade_code) values ($1,$2,$3,'X99')", [SP(4), U(4), SCHOOL_A]);
    expect(await rows(4)).toHaveLength(0);
    expect(await q("select 1 from public.audit_logs where action='league.sync_failed' and entity_id=$1", [U(4)])).toHaveLength(0);
  });
});

describe("changes to an existing learner", () => {
  it("records a class change, effective today, and closes the old row without editing it", async () => {
    const { today } = await dates();
    await learnerWithHistory(5, { inst: SCHOOL_A, code: "B7", member: true });
    await q("insert into public.class_memberships(class_id, student_user_id) values ($1,$2)", [CLASS_A7, U(5)]);
    const r = await rows(5);
    expect(r.map((x) => [x.class_id, x.vf, x.vt, x.end_reason, x.source])).toEqual([[null, "2026-01-01", today, "CLASS_CHANGE", "ADMIN"], [CLASS_A7, today, null, null, "SYNC"]]);
  });
  it("records a promotion, and a change on the day the row started takes effect the next day", async () => {
    const { today, tomorrow } = await dates();
    await q("update public.student_profiles set grade_code='B8' where user_id=$1", [U(5)]);
    const r = await rows(5);
    expect(r).toHaveLength(3);
    expect(r[1]).toMatchObject({ level_code: "B7", vt: tomorrow, end_reason: "PROMOTION" });
    expect(r[2]).toMatchObject({ level_code: "B8", vf: tomorrow, source: "PROMOTION", class_id: null });
    await as(ADMIN);
    expect((await rpc<any>("select public.league_cohort_at($1,$2)", [U(5), today])).level_code).toBe("B7");
    expect((await rpc<any>("select public.league_cohort_at($1,$2)", [U(5), tomorrow])).level_code).toBe("B8");
  });
  it("records a transfer to another school", async () => {
    const { today } = await dates();
    await learnerWithHistory(6, { inst: SCHOOL_A, code: "B7", member: true });
    await q("update public.student_profiles set institution_id=$1 where user_id=$2", [SCHOOL_B, U(6)]);
    const r = await rows(6);
    expect(r.map((x) => [x.institution_id, x.vt, x.end_reason, x.source, x.verification])).toEqual([[SCHOOL_A, today, "TRANSFER", "ADMIN", "VERIFIED"], [SCHOOL_B, null, null, "TRANSFER", "SELF_DECLARED"]]);
  });
  it("treats a move to a lower level as a correction, not a promotion", async () => {
    await learnerWithHistory(7, { inst: SCHOOL_A, code: "B8", member: true });
    await q("update public.student_profiles set grade_code='B7' where user_id=$1", [U(7)]);
    const r = await rows(7);
    expect(r[0].end_reason).toBe("CORRECTION");
    expect(r[1]).toMatchObject({ level_code: "B7", source: "SYNC" });
  });
  it("ends the enrolment when the profile stops being active, and starts a new one if it becomes active again", async () => {
    const { today } = await dates();
    await learnerWithHistory(8, { inst: SCHOOL_A, code: "B7", member: true });
    await q("update public.student_profiles set status='inactive' where user_id=$1", [U(8)]);
    expect((await rows(8)).map((x) => [x.vt, x.end_reason])).toEqual([[today, "WITHDRAWN"]]);
    await as(ADMIN);
    expect(await rpc("select public.league_cohort_at($1)", [U(8)])).toBeNull();
    await q("update public.student_profiles set status='active' where user_id=$1", [U(8)]);
    const r = await rows(8);
    expect(r).toHaveLength(2);
    expect(r[1]).toMatchObject({ vf: today, valid_to: null, source: "SYNC", level_code: "B7" });
  });
  it("leaves the enrolment alone when the new data cannot be placed", async () => {
    await learnerWithHistory(9, { inst: SCHOOL_A, code: "B7", member: true });
    await q("update public.student_profiles set grade_code='X99' where user_id=$1", [U(9)]);
    const r = await rows(9);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ level_code: "B7", valid_to: null });
  });
  it("does nothing when nothing that matters changed", async () => {
    await learnerWithHistory(10, { inst: SCHOOL_A, code: "B7", member: true });
    await q("update public.student_profiles set status='active', grade_code='B7' where user_id=$1", [U(10)]);
    expect(await rows(10)).toHaveLength(1);
  });
});

describe("the existing flow is never broken", () => {
  it("lets the original write succeed when the sync itself fails, and records the failure", async () => {
    await learnerWithHistory(11, { inst: SCHOOL_A, code: "B7", member: true });
    await q("alter function quizbox_league.sync_learner(uuid) rename to sync_learner_off");
    await q("update public.student_profiles set grade_code='B8' where user_id=$1", [U(11)]);
    expect((await q<any>("select grade_code from public.student_profiles where user_id=$1", [U(11)]))[0].grade_code).toBe("B8");
    const failed = await q<any>("select details from public.audit_logs where action='league.sync_failed' and entity_id=$1", [U(11)]);
    expect(failed).toHaveLength(1);
    expect(failed[0].details).toMatchObject({ table: "student_profiles", operation: "UPDATE" });
    await q("alter function quizbox_league.sync_learner_off(uuid) rename to sync_learner");
    expect(await rows(11)).toHaveLength(1);                         // nothing changed; the administrator can repair it
    await as(ADMIN);
    expect((await rpc<any>("select public.league_sync_learner($1)", [U(11)])).level_code).toBe("B8");
    expect(await rows(11)).toHaveLength(2);
  });
  it("lets a half-created learner's account be removed, which the app does to undo a failed set-up, and keeps history of learners who still exist", async () => {
    await db.exec(`begin;
      insert into public.profiles(id, role, status, primary_market_id) values ('${U(12)}','user','active','${GH}');
      insert into public.student_profiles(id,user_id,institution_id,grade_code) values ('${SP(12)}','${U(12)}','${SCHOOL_A}','B7');
    commit;`);
    expect(await rows(12)).toHaveLength(1);
    await q("delete from public.student_profiles where user_id=$1", [U(12)]);
    await q("delete from public.profiles where id=$1", [U(12)]);
    expect(await rows(12)).toHaveLength(0);
    await expect(db.query("delete from quizbox_league.learner_enrolments where learner_user_id=$1", [U(5)])).rejects.toThrow(/LG_HISTORY_IMMUTABLE/);
    await expect(db.query("update quizbox_league.learner_enrolments set level_code='B9' where learner_user_id=$1", [U(5)])).rejects.toThrow(/LG_HISTORY_IMMUTABLE/);
  });
});

describe("administrator repair and the backfill", () => {
  it("lets only an administrator repair one learner, and the backfill no longer counts a learner once repaired", async () => {
    await flag("flags.league_enrolment_sync", false);
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(13), GH]);
    await q("insert into public.student_profiles(id,user_id,institution_id,grade_code) values ($1,$2,$3,'B9')", [SP(13), U(13), SCHOOL_A]);
    await flag("flags.league_enrolment_sync", true);
    expect(await rows(13)).toHaveLength(0);
    await as(ADMIN);
    expect((await rpc<any>("select public.league_backfill_preview($1)", [GH])).would_create).toBeGreaterThanOrEqual(1);
    const before = (await rpc<any>("select public.league_backfill_preview($1)", [GH])).would_create;
    await as(STAFF);
    await err("select public.league_sync_learner($1)", [U(13)], /LG_NOT_AUTHORISED/);
    await as(ADMIN);
    await err("select public.league_sync_learner($1)", [id(9999)], /LG_LEARNER_NOT_FOUND/);
    expect(await rpc<any>("select public.league_sync_learner($1)", [U(13)])).toMatchObject({ level_code: "B9", source: "SYNC" });
    expect((await rpc<any>("select public.league_backfill_preview($1)", [GH])).would_create).toBe(before - 1);
    await as(null);
    await err("select public.league_sync_learner($1)", [U(13)], /permission denied/);
  });
});

describe("rollback", () => {
  it("stops the sync, restores the earlier guard and backfill plan, keeps history, and can be applied again", async () => {
    const total = (await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n;
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select count(*)::int n from pg_trigger where tgname like 'league_sync_%'"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from pg_proc where proname in ('league_sync_learner','sync_learner','sync_trigger','derive_cohort')"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from public.platform_settings where key='flags.league_enrolment_sync'"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from quizbox_league.learner_enrolments"))[0].n).toBe(total);
    await q("update public.student_profiles set grade_code='B9' where user_id=$1", [U(10)]);
    expect(await rows(10)).toHaveLength(1);
    await as(ADMIN);
    expect((await rpc<any>("select public.league_backfill_preview($1)", [GH])).already_enrolled).toBeGreaterThan(0);
    await q("select 1");
    await expect(db.query("delete from public.profiles where id=$1", [U(10)])).rejects.toThrow();   // account removal is blocked again, as after slice A
    await db.exec(read(MIGRATION));
    expect((await q<any>("select value from public.platform_settings where key='flags.league_enrolment_sync'"))[0].value).toBe(false);
  });
});
