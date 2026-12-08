import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

const MIGRATION = "supabase/migrations/20261206030000_league_institutional_aggregation.sql";
const ROLLBACK = "supabase/rollback/league_institutional_aggregation.sql";
const ADMIN = id(1), LEARNER_1 = id(11), LEARNER_2 = id(12), LEARNER_3 = id(13), MARKET = id(100), PERIOD = id(200), POLICY = id(300), VERSION = id(301), REGION = id(400), SCHOOL_A = id(500), SCHOOL_B = id(501), CLASS_A = id(600), CLASS_B = id(601);

const base = `
  create role anon; create role authenticated; create schema auth; create schema quizbox_core; create schema quizbox_league;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  create table public.profiles(id uuid primary key, role text, status text);
  create table public.markets(id uuid primary key, name text);
  create table public.platform_settings(key text not null, value jsonb not null, description text, scope_type text not null default 'global');
  create table public.institutions(id uuid primary key, name text);
  create table public.classes(id uuid primary key, class_name text);
  create table public.academic_levels(code text primary key, is_active boolean default true);
  create table quizbox_league.academic_periods(id uuid primary key, market_id uuid, starts_on date, ends_on date);
  create table quizbox_league.scoring_policies(id uuid primary key, market_id uuid);
  create table quizbox_league.scoring_policy_versions(id uuid primary key, policy_id uuid, status text, content_hash text);
  create table quizbox_league.institution_geo(institution_id uuid primary key, market_id uuid, region_id uuid);
  create table quizbox_league.regions(id uuid primary key, market_id uuid, name text);
  create table quizbox_league.learner_enrolments(id uuid primary key, learner_user_id uuid, market_id uuid, institution_id uuid, class_id uuid, level_code text, valid_from date, valid_to date, verification text);
  create table quizbox_league.index_results(id uuid primary key, policy_version_id uuid, learner_user_id uuid, period_id uuid, index_code text, status text, value numeric, total_seconds integer, completed_at timestamptz, revision_no integer);
  create function quizbox_core.setting(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns jsonb language sql stable security definer set search_path='' as $$ select value from public.platform_settings where key=p_key and scope_type=p_scope_type limit 1 $$;
  create function quizbox_core.flag(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns boolean language sql stable security definer set search_path='' as $$ select coalesce(quizbox_core.setting(p_key,p_scope_type,p_scope)='true'::jsonb,false) $$;
  create function public.qb_challenge_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('admin','owner') and p.status='active') $$;
  create function quizbox_league.require_results_admin() returns void language plpgsql stable security definer set search_path='' as $$ begin if not public.qb_challenge_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode='42501'; end if; end $$;
  insert into public.platform_settings(key,value,scope_type) values
    ('flags.league_scoring_results','true','global'),('flags.league_ranking_contract','true','global'),('flags.league_eligible_ranking_preview','true','global');
  insert into public.profiles values ('${ADMIN}','admin','active'),('${LEARNER_1}','user','active'),('${LEARNER_2}','user','active'),('${LEARNER_3}','user','active');
  insert into public.markets values ('${MARKET}','Ghana');
  insert into public.academic_levels values ('B7',true);
  insert into quizbox_league.academic_periods values ('${PERIOD}','${MARKET}','2026-01-01','2026-04-01');
  insert into quizbox_league.scoring_policies values ('${POLICY}','${MARKET}');
  insert into quizbox_league.scoring_policy_versions values ('${VERSION}','${POLICY}','APPROVED','hash');
  insert into quizbox_league.regions values ('${REGION}','${MARKET}','Greater Accra');
  insert into public.institutions values ('${SCHOOL_A}','School A'),('${SCHOOL_B}','School B');
  insert into public.classes values ('${CLASS_A}','A'),('${CLASS_B}','B');
  insert into quizbox_league.institution_geo values ('${SCHOOL_A}','${MARKET}','${REGION}'),('${SCHOOL_B}','${MARKET}','${REGION}');
  insert into public.platform_settings(key,value,scope_type) values ('flags.league_institutional_aggregation','false','global');
`;

let db: PGlite;
const as = async (user: string | null) => { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]); await db.exec(user ? "set role authenticated" : "set role anon"); };
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => { await as(user); try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); } };
const bad = async (user: string | null, sql: string, params: unknown[], message: RegExp) => { await as(user); try { await expect(db.query(sql, params)).rejects.toThrow(message); } finally { await db.exec("reset role"); } };
const flag = async (key: string, on: boolean) => { await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };

beforeAll(async () => { db = new PGlite(); await db.exec(base); await db.exec(read(MIGRATION)); }, 30_000);
afterAll(async () => { await db.close(); });

describe("Phase 05 bundled administrator aggregation", () => {
  it("fails closed while the bundled flag is off", async () => {
    await bad(ADMIN, "select public.league_results_institutional_preview($1,$2,'QMI','B7','SCHOOL',null,50)", [VERSION, PERIOD], /QB_FEATURE_DISABLED/);
  });

  it("uses verified enrolments as the denominator and labels low coverage provisional", async () => {
    await q("insert into quizbox_league.learner_enrolments values ($1,$2,$3,$4,$5,'B7',$6,null,'VERIFIED')", [id(700), LEARNER_1, MARKET, SCHOOL_A, CLASS_A, "2025-09-01"]);
    await q("insert into quizbox_league.learner_enrolments values ($1,$2,$3,$4,$5,'B7',$6,null,'VERIFIED')", [id(701), LEARNER_2, MARKET, SCHOOL_A, CLASS_A, "2025-09-01"]);
    await q("insert into quizbox_league.learner_enrolments values ($1,$2,$3,$4,$5,'B7',$6,null,'VERIFIED')", [id(702), LEARNER_3, MARKET, SCHOOL_B, CLASS_B, "2025-09-01"]);
    await q("insert into quizbox_league.index_results values ($1,$2,$3,$4,'QMI','OFFICIAL',82,100,'2026-03-01T10:00:00Z',1),($5,$2,$6,$4,'QMI','OFFICIAL',90,100,'2026-03-01T10:00:00Z',1)", [id(800), VERSION, LEARNER_1, PERIOD, id(801), LEARNER_3]);
    await flag("flags.league_institutional_aggregation", true);
    const report = await call<any>(ADMIN, "select public.league_results_institutional_preview($1,$2,'QMI','B7','SCHOOL',null,50)", [VERSION, PERIOD]);
    expect(report).toMatchObject({ scope: "SCHOOL", eligible_count: 3, minimum_cohort: 10, minimum_participation_pct: 50 });
    expect(report.groups_available).toBe(2);
    expect(report.rows.find((row: any) => row.group_id === SCHOOL_A)).toMatchObject({ eligible_count: 2, participant_count: 1, participation_pct: 50, qualification_status: "PROVISIONAL", average_value: 82 });
    expect(report.rows.find((row: any) => row.group_id === SCHOOL_B)).toMatchObject({ eligible_count: 1, participant_count: 1, participation_pct: 100, qualification_status: "PROVISIONAL", average_value: 90 });
  });

  it("supports region and class grouping, is bounded, and is admin-only", async () => {
    const region = await call<any>(ADMIN, "select public.league_results_institutional_preview($1,$2,'QMI','B7','REGION',null,1)", [VERSION, PERIOD]);
    expect(region.rows).toHaveLength(1); expect(region.rows[0]).toMatchObject({ group_id: REGION, group_name: "Greater Accra" });
    const classes = await call<any>(ADMIN, "select public.league_results_institutional_preview($1,$2,'QMI','B7','CLASS',null,50)", [VERSION, PERIOD]);
    expect(classes.groups_available).toBe(2);
    await bad(null, "select public.league_results_institutional_preview($1,$2,'QMI','B7','SCHOOL',null,50)", [VERSION, PERIOD], /permission denied|LG_NOT_AUTHORISED/);
  });

  it("keeps the function callable only by authenticated users and rolls back cleanly", async () => {
    expect((await q<any>("select has_function_privilege('anon','public.league_results_institutional_preview(uuid,uuid,text,text,text,uuid,integer)','execute') a, has_function_privilege('authenticated','public.league_results_institutional_preview(uuid,uuid,text,text,text,uuid,integer)','execute') b"))[0]).toEqual({ a: false, b: true });
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select to_regprocedure('public.league_results_institutional_preview(uuid,uuid,text,text,text,uuid,integer)') p, count(*)::int n from public.platform_settings where key='flags.league_institutional_aggregation'"))[0]).toEqual({ p: null, n: 0 });
  });
});
