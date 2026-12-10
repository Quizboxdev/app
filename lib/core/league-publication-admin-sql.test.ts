import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 08: the publication lifecycle and its two administrator reads. The hierarchy and publication foundation
// migrations are applied unchanged on isolated PostgreSQL. Accounts, markets, consent, the quizbox_core helpers and the scoring
// policy and index_results tables are STAND-INS with the columns the functions use; integration with the real ones is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const FOUNDATION = "supabase/migrations/20261208030000_league_publication_foundation.sql";
const MIGRATION = "supabase/migrations/20261211020000_league_publication_admin_reads.sql";
const ROLLBACK = "supabase/rollback/league_publication_admin_reads.sql";

const GH = id(1001), PERIOD = id(401), POLICY = id(501), VERSION = id(502), SCHOOL = id(201);
const ADMIN = id(1), ADMIN2 = id(2), STRANGER = id(22);
const learner = (n: number) => id(100 + n);
const FLAGS = ["flags.league_hierarchy", "flags.league_ranking_contract", "flags.league_scoring_results", "flags.league_public_leaderboard_v1"];

const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text, full_name text);
  create table public.markets(id uuid primary key, name text, active boolean default true);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text);
  create table public.account_relationships(source_user_id uuid, target_user_id uuid, status text, can_view_progress boolean, consent_status text, valid_from timestamptz default now() - interval '1 day', valid_until timestamptz);
  create table public.student_profiles(user_id uuid primary key, status text, is_minor boolean not null default false, erased_at timestamptz);
  create table public.learner_consent(user_id uuid primary key, status text);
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
  insert into public.profiles values ('${ADMIN}','admin','active','Admin One'),('${ADMIN2}','admin','active','Admin Two'),('${STRANGER}','user','active','Some Stranger');
  insert into public.markets(id,name) values ('${GH}','Ghana');
  insert into public.academic_levels values ('B9',9,true);
  insert into public.institutions(id,name,verified_at) values ('${SCHOOL}','School A',now());
`;

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async (sql: string, params: unknown[] = []) => (await db.query<{ c: any }>(`select ${sql} c`, params)).rows[0].c;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const setFlag = (key: string, value: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(value)]);
const prepare = () => call("public.league_publication_prepare($1,$2,'B9','MASTERY',$3)", [VERSION, PERIOD, "first board"]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(HIERARCHY));
  await db.exec(`
    create table quizbox_league.scoring_policies(id uuid primary key, market_id uuid);
    create table quizbox_league.scoring_policy_versions(id uuid primary key, policy_id uuid, version_no integer, status text);
    create table quizbox_league.index_results(learner_user_id uuid, policy_version_id uuid, period_id uuid, index_code text, revision_no integer, status text, value numeric, total_seconds integer, completed_at timestamptz);
    insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ('${PERIOD}','${GH}','2025/2026',1,current_date - 100,current_date - 10);
    insert into quizbox_league.scoring_policies values ('${POLICY}','${GH}');
    insert into quizbox_league.scoring_policy_versions values ('${VERSION}','${POLICY}',3,'APPROVED');
  `);
  // Twelve learners; the first is a minor with consent, the second a minor without it (so never listed).
  for (let n = 1; n <= 12; n++) {
    await q("insert into public.profiles values ($1,'user','active',$2)", [learner(n), `Learner${n} Surname`]);
    await q("insert into public.student_profiles values ($1,'active',$2,null)", [learner(n), n <= 2]);
    if (n === 1) await q("insert into public.learner_consent values ($1,'granted')", [learner(n)]);
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, verification, source, valid_from) values ($1,$2,$3,'B9','VERIFIED','ADMIN',current_date - 200)", [learner(n), GH, SCHOOL]);
    await q("insert into quizbox_league.index_results values ($1,$2,$3,'QMI',1,'OFFICIAL',$4,100,now())", [learner(n), VERSION, PERIOD, 100 - n]);
  }
  await db.exec(read(FOUNDATION));
  await db.exec(read(MIGRATION));
  for (const key of FLAGS) await q("insert into public.platform_settings(key,value) select $1,'false'::jsonb where not exists (select 1 from public.platform_settings where key=$1)", [key]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("ships off and refuses even an administrator until all four switches are on", async () => {
    for (const key of FLAGS) expect((await q("select value from public.platform_settings where key=$1", [key]))[0].value).toBe(false);
    for (const on of [FLAGS.slice(0, 3), FLAGS.slice(1)]) {
      for (const key of FLAGS) await setFlag(key, on.includes(key));
      await as(ADMIN);
      await err("select public.league_publication_list($1)", [GH], /QB_FEATURE_DISABLED/);
      await err("select public.league_publication_rows($1)", [id(999)], /QB_FEATURE_DISABLED/);
    }
    for (const key of FLAGS) await setFlag(key, true);
  });
});

describe("who may read", () => {
  it("is for administrators only: not a signed-in stranger, a listed learner or a visitor", async () => {
    for (const user of [STRANGER, learner(1)]) {
      await as(user);
      await err("select public.league_publication_list($1)", [GH], /LG_NOT_AUTHORISED/);
      await err("select public.league_publication_rows($1)", [id(999)], /LG_NOT_AUTHORISED/);
    }
    await as(null);
    await err("select public.league_publication_list($1)", [GH], /permission denied/);
    await as(ADMIN);
    await err("select * from quizbox_league.public_leaderboard_rows", [], /permission denied/);
    await err("select public.league_publication_list(null)", [], /LG_ARGUMENT_REQUIRED/);
    await err("select public.league_publication_rows($1)", [id(999)], /LG_PUBLIC_SNAPSHOT_NOT_FOUND/);
  });
});

describe("the lifecycle seen through the reads", () => {
  let sid: string;
  it("lists a prepared draft and shows exactly the names that would be public", async () => {
    await as(ADMIN);
    expect(await call("public.league_publication_list($1)", [GH])).toEqual([]);
    sid = (await prepare()).snapshot_id;
    const [item] = await call("public.league_publication_list($1)", [GH]);
    expect(item).toMatchObject({ snapshot_id: sid, status: "DRAFT", category: "MASTERY", level_code: "B9", academic_year: "2025/2026", term: 1, policy_version_no: 3, eligible_count: 11, row_count: 11, notes: "first board", created_by_me: true, published_at: null });
    const preview = await call("public.league_publication_rows($1)", [sid]);
    expect(Object.keys(preview.rows[0]).sort()).toEqual(["display_name", "rank", "rank_movement", "shared", "value"]);
    expect(preview.rows[0]).toMatchObject({ rank: 1, display_name: "Learner1 S.", value: 99 });
    expect(preview.rows.map((r: any) => r.display_name)).not.toContain("Learner2 S.");
    expect(JSON.stringify(preview)).not.toContain(learner(1));
    await as(null);
    expect((await call("public.league_public_leaderboard($1,'B9')", [GH])).published).toBe(false);
  });
  it("refuses publishing a draft, and records that the database lets the drafter approve their own", async () => {
    await as(ADMIN);
    await err("select public.league_publication_publish($1)", [sid], /LG_PUBLIC_SNAPSHOT_NOT_APPROVED/);
    await call("public.league_publication_approve($1)", [sid]);
    expect((await call("public.league_publication_list($1)", [GH]))[0]).toMatchObject({ status: "APPROVED", approved_by_creator: true });
    await err("select public.league_publication_approve($1)", [sid], /LG_PUBLIC_SNAPSHOT_STATE/);
  });
  it("publishes for the public, and a second board retires the first", async () => {
    await as(ADMIN);
    await call("public.league_publication_publish($1)", [sid]);
    await as(null);
    const board = await call("public.league_public_leaderboard($1,'B9')", [GH]);
    expect(board.published).toBe(true);
    expect(board.rows).toHaveLength(11);
    await as(ADMIN2);
    const next = (await prepare()).snapshot_id;
    await call("public.league_publication_approve($1)", [next]);
    await call("public.league_publication_publish($1)", [next]);
    const list = await call("public.league_publication_list($1)", [GH]);
    expect(list.map((x: any) => [x.snapshot_id, x.status, x.created_by_me])).toEqual([[next, "PUBLISHED", true], [sid, "RETIRED", false]]);
  });
});

describe("rollback", () => {
  it("removes only the two reads and keeps the snapshots and the lifecycle", async () => {
    await db.exec("reset role");
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_publication_list','league_publication_rows')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from pg_proc where proname = 'league_publication_publish'"))[0].n).toBe(1);
    expect((await q("select count(*)::int n from quizbox_league.public_leaderboard_snapshots"))[0].n).toBe(2);
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_publication_list','league_publication_rows')"))[0].n).toBe(2);
  });
});
