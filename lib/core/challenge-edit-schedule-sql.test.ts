import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const MIG_FOUNDATION = read("../../supabase/migrations/20261021100000_challenges_foundation.sql");
const MIG_EXT = read("../../supabase/migrations/20261022100000_challenges_extensions.sql");
const MIG_LIMITS = read("../../supabase/migrations/20261034100000_student_academic_limits.sql");
const MIG_LIVE = read("../../supabase/migrations/20261065100000_challenge_live_details.sql");
const MIG_NEW = read("../../supabase/migrations/20261130100000_challenge_edit_schedule.sql");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [TEACHER, PLAYER] = [1, 2].map(id);

let db: PGlite;
const as = (u: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [u]);
const rpc = async (sql: string, p: unknown[] = []) => Object.values((await db.query<Record<string, any>>(sql, p)).rows[0] ?? {})[0] as any;
const fails = async (sql: string, p: unknown[], re: RegExp) => {
  await db.exec("savepoint s");
  try { await db.query(sql, p); } catch (e) { await db.exec("rollback to savepoint s"); expect(String((e as Error).message)).toMatch(re); return; }
  await db.exec("release savepoint s"); throw new Error(`expected ${re}`);
};
const hours = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();
const qs = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ question_text: `Question ${i + 1}`, options: ["A", "B", "C"], correct_index: 0 })));
const update = (cid: string, patch: Record<string, unknown>) => rpc("select public.challenge_update($1,$2)", [cid, JSON.stringify(patch)]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated,service_role;
    create table public.profiles(id uuid primary key, role text, full_name text, school_name text, status text default 'active');
    create table public.student_profiles(id uuid primary key, user_id uuid unique, grade text default 'B7', grade_code text default 'B7', managed_by uuid);
    create table public.classes(id uuid primary key, primary_teacher_id uuid, teacher_id uuid, status text default 'active');
    create table public.class_memberships(id uuid primary key, class_id uuid, student_user_id uuid, status text default 'active');
    create table public.institutions(id uuid primary key, name text);
    create table public.institution_memberships(id uuid primary key, institution_id uuid, user_id uuid, status text default 'active');
    create table public.teacher_profiles(id uuid primary key, user_id uuid unique);
    create table public.questions(id uuid primary key);
    create table public.user_capabilities(user_id uuid, capability text, active boolean default true);
    create table public.audit_logs(id bigserial primary key, actor_user_id uuid, action text, entity_type text, entity_id uuid, status text default 'ok', details jsonb default '{}', created_at timestamptz default now());
    create function public.qb_is_platform_admin() returns boolean language sql stable as $$ select false $$;
    create function public.qb_my_access() returns jsonb language sql stable as $$ select jsonb_build_object('gated', false, 'exhausted', false) $$;
    grant select on public.profiles, public.student_profiles, public.classes, public.class_memberships, public.institutions, public.institution_memberships, public.teacher_profiles to authenticated;
    insert into public.profiles values ('${TEACHER}','TEACHER','Teacher','Accra High'),('${PLAYER}','STUDENT','Player','Accra High');
    insert into public.student_profiles values ('${id(10)}','${PLAYER}','B7','B7');
    insert into public.teacher_profiles values ('${id(11)}','${TEACHER}');
  `);
  await db.exec(MIG_FOUNDATION);
  await db.exec(MIG_EXT);
  await db.exec(MIG_LIMITS);
  await db.exec(MIG_LIVE);
  await db.exec(MIG_NEW);
  await db.exec("begin");
});
afterAll(async () => { await db.close(); });

describe("challenge_update schedule extension", () => {
  it("allows setting or extending starts_at when live with 0 attempts, but locks it once a player starts", async () => {
    await as(TEACHER);
    const created = await rpc("select public.challenge_create('Schedule Test','sum','general_knowledge','PUBLIC',3,600,1,null,null,null,null)");
    await rpc("select public.challenge_set_questions($1,$2)", [created.id, qs(3)]);
    await rpc("select public.challenge_publish($1)", [created.id]);

    // Live with no attempts yet: creator can set/extend starts_at and ends_at
    expect((await update(created.id, { starts_at: hours(4), ends_at: hours(24) })).ok).toBe(true);
    const details = await rpc("select public.challenge_creator_get($1)", [created.id]);
    expect(details.attempt_count).toBe(0);

    // Move starts_at to past, then have a player start an attempt
    expect((await update(created.id, { starts_at: hours(-1) })).ok).toBe(true);
    await as(PLAYER);
    await rpc("select public.challenge_start($1, null, 1)", [created.slug]);

    // Now live with an attempt: moving starts_at is refused while LIVE
    await as(TEACHER);
    await fails("select public.challenge_update($1,$2)", [created.id, JSON.stringify({ starts_at: hours(5) })], /ALREADY_OPENED/);
    // Closing time can still be extended
    expect((await update(created.id, { ends_at: hours(48) })).ok).toBe(true);
  });
});
