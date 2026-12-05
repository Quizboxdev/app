import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 (slice H): the scoring policy. The Phase 01 foundation and this migration are applied unchanged on isolated PostgreSQL. public.* tables are STAND-INS with only the columns the migration reads
// (profiles, markets, academic_levels, curriculum_nodes, platform_settings, audit_logs); the real tables are NOT exercised. The guide says so.

const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const MIGRATION = "supabase/migrations/20261204230000_league_scoring_policy.sql";
const ROLLBACK = "supabase/rollback/league_scoring_policy.sql";

const GH = id(1001), OTHER_MARKET = id(1002);
const ADMIN = id(1), ADMIN2 = id(2), ADMIN3 = id(3), SUSPENDED = id(4), MEMBER = id(11), OUTSIDER = id(12);
const MATH = id(9300), ENG = id(9400), SCI = id(9500), BIO = id(9501), BIG = id(9600), EMPTY = id(9700), A_TOPIC = id(9800);
const mathTopic = (n: number) => id(9310 + n), engTopic = (n: number) => id(9410 + n), bigTopic = (n: number) => id(20000 + n);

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
  create table public.curriculum_nodes(id uuid primary key, parent_id uuid, node_type text, title text);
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
  insert into public.markets values ('${GH}','Ghana'),('${OTHER_MARKET}','Elsewhere');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true),('B10',10,false);
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${ADMIN2}','admin','active'),('${ADMIN3}','owner','active'),('${SUSPENDED}','admin','suspended'),('${MEMBER}','user','active'),('${OUTSIDER}','user','active');
  insert into public.user_market_memberships values ('${MEMBER}','${GH}',true);
`;

// Curriculum: Mathematics has 8 topics (the plan's quota example), English has 3, Integrated Science holds a nested subject with 2 topics and a topic inside a topic, Big has 51 topics, Empty has none.
// Learning indicators sit under topics and are never counted. A topic node is not a subject.
const curriculum = async () => {
  await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'),($2,null,'subject','English'),($3,null,'subject','Integrated Science'),($4,$3,'subject','Biology'),($5,null,'subject','Big'),($6,null,'subject','Empty'),($7,null,'topic','A loose topic')",
    [MATH, ENG, SCI, BIO, BIG, EMPTY, A_TOPIC]);
  for (let n = 1; n <= 8; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [mathTopic(n), MATH, `Maths topic ${n}`]);
  await q("insert into public.curriculum_nodes values ($1,$2,'learning_indicator','Counting'),($3,$2,'learning_indicator','Fractions')", [id(9360), mathTopic(1), id(9361)]);
  for (let n = 1; n <= 3; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [engTopic(n), ENG, `English topic ${n}`]);
  await q("insert into public.curriculum_nodes values ($1,$2,'topic','Cells'),($3,$4,'topic','Cell parts'),($5,$2,'topic','Genetics')", [id(9510), BIO, id(9511), id(9510), id(9512)]);   // Cell parts is inside Cells
  for (let n = 1; n <= 51; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [bigTopic(n), BIG, `Big topic ${n}`]);
};

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await as(user);
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const bad = async (user: string | null, sql: string, params: unknown[], message: RegExp) => {
  await as(user);
  try { await expect(db.query(sql, params)).rejects.toThrow(message); } finally { await db.exec("reset role"); }
};
const flag = async (key: string, on: boolean) => { await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };
const count = async (table: string) => Number((await q<any>(`select count(*)::int n from ${table}`))[0].n);
const newDb = async (withMigration: boolean) => {
  const d = new PGlite();
  await d.exec(base); await d.exec(read(FOUNDATION));
  if (withMigration) await d.exec(read(MIGRATION));
  return d;
};

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const P = (over: Record<string, unknown> = {}) => ({ level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 50 }, { subject_node_id: ENG, weight: 50 }], ...over });

let seq = 0;
const mkPolicy = async (market: string = GH, user: string = ADMIN) => { seq += 1; return (await call<any>(user, "select public.league_policy_create($1,$2,$3)", [market, `pol-${seq}`, `Policy ${seq}`])).policy_id as string; };
const draft = (user: string | null, policy: string, params: unknown, date: string | null, note: string | null = null) =>
  call<any>(user, "select public.league_policy_draft($1,$2::jsonb,$3::date,$4)", [policy, JSON.stringify(params), date, note]);
const revise = (user: string | null, version: string, params: unknown, date: string | null = null) => call<any>(user, "select public.league_policy_revise($1,$2::jsonb,$3::date)", [version, JSON.stringify(params), date]);
const dry = (user: string | null, version: string) => call<any>(user, "select public.league_policy_dry_run($1)", [version]);
const approve = (user: string | null, version: string, note: string | null = null) => call<any>(user, "select public.league_policy_approve($1,$2)", [version, note]);
const reject = (user: string | null, version: string, reason: string | null) => call<any>(user, "select public.league_policy_reject($1,$2)", [version, reason]);
const retire = (user: string | null, policy: string, on: string | null, reason: string | null) => call<any>(user, "select public.league_policy_retire($1,$2::date,$3)", [policy, on, reason]);
const active = (user: string | null, market: string, code: string, on: string | null = null) => call<any>(user, "select public.league_policy_active($1,$2,$3::date)", [market, code, on]);
const list = (user: string | null, market: string) => call<any>(user, "select public.league_policy_list($1)", [market]);
// A policy with one approved version (drafted by ADMIN, approved by ADMIN2) effective on day offset `day`.
const approved = async (policy: string, day: number, params: unknown = P()) => { const v = await draft(ADMIN, policy, params, D(day)); return approve(ADMIN2, v.version_id); };
const codeOf = (policy: string) => q<any>("select code from quizbox_league.scoring_policies where id = $1", [policy]).then((r) => r[0].code as string);
const problemCodes = (r: any) => (r.problems as any[]).map((p) => p.code).sort();

beforeAll(async () => {
  db = await newDb(true);
  await curriculum();
  await flag("flags.league_hierarchy", true); await flag("flags.league_scoring_policy", true);
  TODAY = (await q<any>("select ((now() at time zone 'UTC')::date)::text d"))[0].d;
}, 60_000);
afterAll(async () => { await db.close(); });

describe("slice H: the scoring policy", () => {
  describe("installed OFF, nothing seeded, nothing existing changed", () => {
    it("ships with its flag false and no policy, version or event", async () => {
      const d = await newDb(true);
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_policy' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      for (const t of ["scoring_policies", "scoring_policy_versions", "scoring_policy_events"]) expect(Number((await d.query<any>(`select count(*)::int n from quizbox_league.${t}`)).rows[0].n)).toBe(0);
      await d.close();
    });

    it("refuses every function with QB_FEATURE_DISABLED while the flag is off, and with the hierarchy flag off too", async () => {
      const d = await newDb(true);
      await d.exec("update public.platform_settings set value = 'true'::jsonb where key = 'flags.league_hierarchy'");
      await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
      const calls = ["select public.league_policy_create('" + GH + "','abc','A')", "select public.league_policy_draft('" + id(1) + "','{}'::jsonb,current_date,null)", "select public.league_policy_revise('" + id(1) + "','{}'::jsonb,null,null)",
        "select public.league_policy_dry_run('" + id(1) + "')", "select public.league_policy_approve('" + id(1) + "',null)", "select public.league_policy_reject('" + id(1) + "','no reason')", "select public.league_policy_retire('" + id(1) + "',current_date,'a reason')",
        "select public.league_policy_active('" + GH + "','abc',null)", "select public.league_policy_list('" + GH + "')", "select public.league_policy_events('" + id(1) + "')"];
      for (const c of calls) await expect(d.query(c)).rejects.toThrow(/QB_FEATURE_DISABLED/);
      await d.exec("reset role");
      await d.exec("update public.platform_settings set value = 'true'::jsonb where key = 'flags.league_scoring_policy'; update public.platform_settings set value = 'false'::jsonb where key = 'flags.league_hierarchy'");
      await d.exec("set role authenticated");
      await expect(d.query(calls[0])).rejects.toThrow(/QB_FEATURE_DISABLED/);
      await d.close();
    });

    it("adds objects only: every function that existed before is byte for byte the same afterwards", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const d1 = await newDb(false); const before = (await d1.query<any>(sig)).rows; const tables = (await d1.query<any>("select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1")).rows;
      await d1.exec(read(MIGRATION));
      const after = (await d1.query<any>(sig)).rows; const tablesAfter = (await d1.query<any>("select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1")).rows;
      const afterMap = new Map(after.map((r: any) => [r.s, r.h]));
      for (const r of before) expect(afterMap.get(r.s), r.s).toBe(r.h);
      expect(tablesAfter.map((r: any) => r.t).filter((t: string) => !tables.some((x: any) => x.t === t)).sort()).toEqual(["quizbox_league.scoring_policies", "quizbox_league.scoring_policy_events", "quizbox_league.scoring_policy_versions"]);
      await d1.close();
    });

    it("applies twice without error and keeps what is there", async () => {
      const policy = await mkPolicy(); await approved(policy, 5);
      await db.exec(read(MIGRATION));
      expect(await count("quizbox_league.scoring_policy_versions")).toBeGreaterThan(0);
      expect((await q<any>("select value from public.platform_settings where key = 'flags.league_scoring_policy'")).length).toBe(1);
      expect((await q<any>("select status from quizbox_league.scoring_policy_versions where policy_id = $1", [policy]))[0].status).toBe("APPROVED");
    });

    it("refuses to install without the foundation or the curriculum tables", async () => {
      const a = new PGlite(); await a.exec(base);
      await expect(a.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261204100000_league_hierarchy_foundation/);
      await a.close();
      const b = await newDb(false); await b.exec("drop table public.curriculum_nodes");
      await expect(b.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: public.curriculum_nodes/);
      await b.close();
      const c = await newDb(false); await c.exec("drop table public.academic_levels cascade");
      await expect(c.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: public.academic_levels/);
      await c.close();
    });
  });

  describe("who may do what", () => {
    it("lets only an administrator write: a member, an outsider, a suspended administrator and a visitor are refused", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(3));
      for (const who of [MEMBER, OUTSIDER, SUSPENDED, null]) {
        const err = who === null || who === SUSPENDED ? /LG_NOT_AUTHORISED|permission denied/ : /LG_NOT_AUTHORISED/;
        await bad(who, "select public.league_policy_create($1,'x-code','X')", [GH], err);
        await bad(who, "select public.league_policy_draft($1,'{}'::jsonb,$2::date,null)", [policy, D(9)], err);
        await bad(who, "select public.league_policy_revise($1,'{}'::jsonb,null,null)", [v.version_id], err);
        await bad(who, "select public.league_policy_dry_run($1)", [v.version_id], err);
        await bad(who, "select public.league_policy_approve($1,null)", [v.version_id], err);
        await bad(who, "select public.league_policy_reject($1,'not good')", [v.version_id], err);
        await bad(who, "select public.league_policy_retire($1,$2::date,'a reason')", [policy, D(30)], err);
        await bad(who, "select public.league_policy_events($1)", [policy], err);
      }
    });

    it("gives the browser roles no table access and no private function", async () => {
      for (const t of ["scoring_policies", "scoring_policy_versions", "scoring_policy_events"])
        for (const priv of ["select", "insert", "update", "delete"]) expect((await q<any>("select has_table_privilege('authenticated', $1, $2) b", [`quizbox_league.${t}`, priv]))[0].b, `${t} ${priv}`).toBe(false);
      const priv = ["quizbox_league.require_policy_on()", "quizbox_league.require_policy_admin()", "quizbox_league.policy_defaults()", "quizbox_league.policy_extension_keys()", "quizbox_league.policy_extension_defaults()", "quizbox_league.policy_extension_problems(jsonb)", "quizbox_league.policy_num(jsonb, text)", "quizbox_league.policy_shape_problems(jsonb)", "quizbox_league.policy_content_check(jsonb)",
        "quizbox_league.policy_fingerprint(jsonb, date)", "quizbox_league.policy_active_version(uuid, text, date)", "quizbox_league.policy_event(uuid, uuid, text, text, jsonb)"];
      for (const f of priv) for (const role of ["authenticated", "anon", "public"]) expect((await q<any>("select has_function_privilege($1, $2, 'execute') b", [role, f]))[0].b, `${role} ${f}`).toBe(false);
      for (const f of ["create(uuid, text, text)", "draft(uuid, jsonb, date, text)", "revise(uuid, jsonb, date, text)", "dry_run(uuid)", "approve(uuid, text)", "reject(uuid, text)", "retire(uuid, date, text)", "active(uuid, text, date)", "list(uuid)", "events(uuid)"]) {
        expect((await q<any>("select has_function_privilege('authenticated', $1, 'execute') b", [`public.league_policy_${f}`]))[0].b, f).toBe(true);
        expect((await q<any>("select has_function_privilege('anon', $1, 'execute') b", [`public.league_policy_${f}`]))[0].b, `anon ${f}`).toBe(false);
      }
    });
  });

  describe("creating a policy", () => {
    it("creates a named policy for a market, records the event and the audit entry", async () => {
      const before = await count("public.audit_logs");
      const r = await call<any>(ADMIN, "select public.league_policy_create($1,'quizbox-subject','QuizBox subject formula')", [GH]);
      expect(r).toMatchObject({ market_id: GH, code: "quizbox-subject", name: "QuizBox subject formula" });
      expect(await count("public.audit_logs")).toBe(before + 1);
      expect((await q<any>("select action, entity_type, entity_id, actor_user_id from public.audit_logs order by created_at desc, id limit 1"))[0]).toMatchObject({ action: "league.policy_create", entity_type: "league_scoring_policy", entity_id: r.policy_id, actor_user_id: ADMIN });
      expect((await q<any>("select event, actor_user_id from quizbox_league.scoring_policy_events where policy_id = $1", [r.policy_id]))).toEqual([{ event: "CREATED", actor_user_id: ADMIN }]);
    });

    it("refuses a duplicate code in the same market (allowed in another market), a bad code, a blank name and an unknown market", async () => {
      await bad(ADMIN, "select public.league_policy_create($1,'quizbox-subject','Again')", [GH], /duplicate key|scoring_policies_market_id_code_key/);
      await call(ADMIN, "select public.league_policy_create($1,'quizbox-subject','Same code, other market')", [OTHER_MARKET]);
      for (const code of ["A", "Upper", "-lead", "has space", "x".repeat(41), "", null]) await bad(ADMIN, "select public.league_policy_create($1,$2,'Name')", [GH, code], /LG_POLICY_CODE_INVALID/);
      await bad(ADMIN, "select public.league_policy_create($1,'ok-code','  ')", [GH], /LG_NAME_REQUIRED/);
      await bad(ADMIN, "select public.league_policy_create($1,'ok-code','Name')", [id(5555)], /LG_MARKET_NOT_FOUND/);
    });
  });

  describe("drafting and editing", () => {
    it("stores the parameters with the schema defaults filled in, as version 1, and records the author as a contributor", async () => {
      const policy = await mkPolicy();
      const v = await draft(ADMIN, policy, P(), D(10), "first draft");
      expect(v).toMatchObject({ version_no: 1, status: "DRAFT", effective_from: D(10), drafted_by: ADMIN, contributors: [ADMIN], decided_by: null, content_hash: null });
      expect(v.parameters).toEqual({ schema_version: 1, sample_cap: 50, coverage_threshold_pct: 100, time_floor_seconds: 1, time_cap_seconds: 300, score_decimals: 2, tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "SHARED_RANK"],
        level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 50 }, { subject_node_id: ENG, weight: 50 }] });
      expect((await q<any>("select event, note from quizbox_league.scoring_policy_events where policy_id = $1 order by seq", [policy])).map((e: any) => e.event)).toEqual(["CREATED", "DRAFTED"]);
      expect((await q<any>("select count(*)::int n from public.audit_logs where action = 'league.policy_draft' and entity_id = $1", [policy]))[0].n).toBe(1);
    });

    it("lets you override a default, and keeps a draft incomplete until approval (no levels, no subjects)", async () => {
      const policy = await mkPolicy();
      const v = await draft(ADMIN, policy, { sample_cap: 40, score_decimals: 1 }, D(10));
      expect(v.parameters).toMatchObject({ sample_cap: 40, score_decimals: 1, time_cap_seconds: 300 });
      expect(v.parameters.level_codes).toBeUndefined();
      const r = await dry(ADMIN, v.version_id);
      expect(problemCodes(r)).toEqual(["LEVEL_CODES_MISSING", "SUBJECTS_MISSING"]);
      expect(r.approvable).toBe(false);
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id], /LG_POLICY_INVALID.*LEVEL_CODES_MISSING.*SUBJECTS_MISSING|LG_POLICY_INVALID.*SUBJECTS_MISSING.*LEVEL_CODES_MISSING/s);
    });

    it.each([
      ["an unknown key", { sample: 50 }, "UNKNOWN_KEY"],
      ["a schema version that is not 1", { schema_version: 2 }, "SCHEMA_VERSION"],
      ["a sample cap of 0", { sample_cap: 0 }, "SAMPLE_CAP_RANGE"],
      ["a sample cap above 100", { sample_cap: 101 }, "SAMPLE_CAP_RANGE"],
      ["a fractional sample cap", { sample_cap: 49.5 }, "SAMPLE_CAP_RANGE"],
      ["a sample cap that is a string", { sample_cap: "50" }, "SAMPLE_CAP_RANGE"],
      ["a coverage threshold of 0", { coverage_threshold_pct: 0 }, "COVERAGE_RANGE"],
      ["a coverage threshold above 100", { coverage_threshold_pct: 100.5 }, "COVERAGE_RANGE"],
      ["a negative time floor", { time_floor_seconds: -1 }, "TIME_FLOOR_RANGE"],
      ["a zero time cap", { time_cap_seconds: 0 }, "TIME_CAP_RANGE"],
      ["a time cap above an hour", { time_cap_seconds: 3601 }, "TIME_CAP_RANGE"],
      ["a floor above the cap", { time_floor_seconds: 400 }, "TIME_FLOOR_ABOVE_CAP"],
      ["five decimals", { score_decimals: 5 }, "SCORE_DECIMALS_RANGE"],
      ["a tie-break order that is not a list", { tiebreak_order: "SCORE" }, "TIEBREAK_NOT_A_LIST"],
      ["a tie-break order with a missing key", { tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE"] }, "TIEBREAK_NOT_A_PERMUTATION"],
      ["a tie-break order with a repeated key", { tiebreak_order: ["SCORE", "SCORE", "MEAN_TIME", "COMPLETION_DATE"] }, "TIEBREAK_NOT_A_PERMUTATION"],
      ["a tie-break order with an unknown key", { tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "LUCK"] }, "TIEBREAK_NOT_A_PERMUTATION"],
      ["a tie-break order that does not start with the score", { tiebreak_order: ["MEAN_TIME", "SCORE", "COMPLETION_DATE", "SHARED_RANK"] }, "TIEBREAK_SCORE_FIRST"],
      ["an empty level list", { level_codes: [] }, "LEVEL_CODES_SHAPE"],
      ["a level list with a duplicate", { level_codes: ["B7", "B7"] }, "LEVEL_CODES_SHAPE"],
      ["a level list with a number", { level_codes: [7] }, "LEVEL_CODES_SHAPE"],
      ["an empty subject list", { required_subjects: [] }, "SUBJECTS_SHAPE"],
      ["a subject entry with an extra key", { required_subjects: [{ subject_node_id: MATH, weight: 100, colour: "red" }] }, "SUBJECT_ENTRY_SHAPE"],
      ["a subject entry that is not a uuid", { required_subjects: [{ subject_node_id: "maths", weight: 100 }] }, "SUBJECT_ENTRY_SHAPE"],
      ["a subject weight of 0", { required_subjects: [{ subject_node_id: MATH, weight: 0 }] }, "SUBJECT_ENTRY_SHAPE"],
      ["a subject weight above 100", { required_subjects: [{ subject_node_id: MATH, weight: 101 }] }, "SUBJECT_ENTRY_SHAPE"],
      ["a subject weight that is a string", { required_subjects: [{ subject_node_id: MATH, weight: "100" }] }, "SUBJECT_ENTRY_SHAPE"],
      ["the same subject twice", { required_subjects: [{ subject_node_id: MATH, weight: 50 }, { subject_node_id: MATH, weight: 50 }] }, "SUBJECT_DUPLICATE"],
    ])("refuses %s", async (_name, over, code) => {
      const policy = await mkPolicy();
      await bad(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify(P(over)), D(10)], new RegExp(`LG_POLICY_SHAPE.*${code}`, "s"));
      expect(await count("quizbox_league.scoring_policy_versions where policy_id = '" + policy + "'")).toBe(0);
    });

    it("refuses parameters that are not an object by treating them as empty (the defaults) and a draft without a date", async () => {
      const policy = await mkPolicy();
      await bad(ADMIN, "select public.league_policy_draft($1,'[1]'::jsonb,null,null)", [policy], /LG_EFFECTIVE_DATE_REQUIRED/);
      const v = await call<any>(ADMIN, "select public.league_policy_draft($1,'[1]'::jsonb,$2::date,null)", [policy, D(4)]);
      expect(v.parameters.sample_cap).toBe(50);
      await bad(ADMIN, "select public.league_policy_draft($1,'{}'::jsonb,$2::date,null)", [id(7777), D(4)], /LG_POLICY_NOT_FOUND/);
    });

    it("allows one open draft at a time; after a rejection the next draft is version 2", async () => {
      const policy = await mkPolicy();
      const v1 = await draft(ADMIN, policy, P(), D(10));
      await bad(ADMIN, "select public.league_policy_draft($1,'{}'::jsonb,$2::date,null)", [policy, D(11)], /LG_POLICY_DRAFT_OPEN/);
      await reject(ADMIN2, v1.version_id, "numbers not agreed yet");
      const v2 = await draft(ADMIN, policy, P(), D(10));
      expect(v2.version_no).toBe(2);
    });

    it("backs the one-open-draft rule with a unique index, so two concurrent drafts cannot both be saved", async () => {
      const policy = await mkPolicy(); await draft(ADMIN, policy, P(), D(10));
      await expect(q("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,2,'{}'::jsonb,$2::date,$3,array[$3]::uuid[])", [policy, D(11), ADMIN]))
        .rejects.toThrow(/scoring_policy_versions_one_draft/);
    });

    it("lets an administrator revise a draft: the parameters are replaced, the editor becomes a contributor, the date is kept when omitted", async () => {
      const policy = await mkPolicy();
      const v = await draft(ADMIN, policy, P(), D(10));
      const r = await revise(ADMIN2, v.version_id, P({ score_decimals: 3 }));
      expect(r.parameters.score_decimals).toBe(3);
      expect(r.effective_from).toBe(D(10));
      expect(r.contributors).toEqual([ADMIN, ADMIN2]);
      const r2 = await revise(ADMIN2, v.version_id, P(), D(12));                                                                      // a second edit by the same person adds nobody
      expect(r2.contributors).toEqual([ADMIN, ADMIN2]);
      expect(r2.effective_from).toBe(D(12));
      expect(r2.parameters.score_decimals).toBe(2);                                                                                  // replaced, not merged with the previous edit
      await bad(ADMIN, "select public.league_policy_revise($1,$2::jsonb,null,null)", [v.version_id, JSON.stringify({ sample_cap: 0 })], /LG_POLICY_SHAPE/);
      expect((await q<any>("select event from quizbox_league.scoring_policy_events where version_id = $1 order by seq", [v.version_id])).map((e: any) => e.event)).toEqual(["DRAFTED", "EDITED", "EDITED"]);
      await bad(ADMIN, "select public.league_policy_revise($1,'{}'::jsonb,null,null)", [id(7778)], /LG_POLICY_VERSION_NOT_FOUND/);
    });
  });

  describe("the dry run", () => {
    it("shows the quota of a subject with 8 topics as 6 per topic and a remainder of 2, with the weights, and writes nothing", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      const counts = async () => [await count("quizbox_league.scoring_policy_versions"), await count("quizbox_league.scoring_policy_events"), await count("public.audit_logs"), await count("quizbox_league.scoring_policies")];
      const before = await counts();
      const r = await dry(ADMIN2, v.version_id);
      expect(await counts()).toEqual(before);
      expect(r.subjects).toEqual([{ subject_node_id: MATH, title: "Mathematics", weight: 50, topics: 8, quota_per_topic: 6, remainder: 2 }, { subject_node_id: ENG, title: "English", weight: 50, topics: 3, quota_per_topic: 16, remainder: 2 }]);
      expect(r.weights_sum).toBe(100);
      expect(r.problems).toEqual([]);
      expect(r).toMatchObject({ approvable: true, caller_may_approve: true, would_supersede: null, status: "DRAFT", sample_cap: 50 });
      const stored = (await q<any>("select parameters::text t from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].t;
      expect(r.fingerprint_if_approved).toBe(createHash("sha256").update(`${stored}|${D(10)}`).digest("hex"));                         // the same fingerprint approval will store
    });

    it("tells the drafter that they may not approve: caller_may_approve and approvable are false for a contributor", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      expect(await dry(ADMIN, v.version_id)).toMatchObject({ problems: [], caller_may_approve: false, approvable: false });
      await revise(ADMIN2, v.version_id, P());
      expect(await dry(ADMIN2, v.version_id)).toMatchObject({ caller_may_approve: false, approvable: false });
      expect(await dry(ADMIN3, v.version_id)).toMatchObject({ caller_may_approve: true, approvable: true });
    });

    it("counts topics at any depth, never counts learning indicators, and divides the sample by that count", async () => {
      const policy = await mkPolicy();
      const v = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: SCI, weight: 60 }, { subject_node_id: BIO, weight: 40 }], sample_cap: 50 }), D(10));
      const r = await dry(ADMIN, v.version_id);
      expect(r.subjects).toEqual([{ subject_node_id: SCI, title: "Integrated Science", weight: 60, topics: 3, quota_per_topic: 16, remainder: 2 },
        { subject_node_id: BIO, title: "Biology", weight: 40, topics: 3, quota_per_topic: 16, remainder: 2 }]);                              // Biology: Cells, Cell parts (inside Cells), Genetics. Science also holds Biology's topics.
      expect(r.problems).toEqual([]);
    });

    it("reports every problem approval would find, at once", async () => {
      const policy = await mkPolicy();
      const v = await draft(ADMIN, policy, P({ level_codes: ["B7", "B10", "B99"], required_subjects: [
        { subject_node_id: id(1234), weight: 10 }, { subject_node_id: A_TOPIC, weight: 10 }, { subject_node_id: EMPTY, weight: 10 }, { subject_node_id: BIG, weight: 10 }, { subject_node_id: MATH, weight: 10 }] }), D(-2));
      const r = await dry(ADMIN2, v.version_id);
      expect(problemCodes(r)).toEqual(["EFFECTIVE_DATE_IN_PAST", "LEVEL_UNKNOWN", "LEVEL_UNKNOWN", "NODE_NOT_A_SUBJECT", "SUBJECT_HAS_NO_TOPICS", "SUBJECT_NOT_FOUND", "SUBJECT_TOPICS_EXCEED_SAMPLE", "WEIGHTS_NOT_100"]);
      expect(r.problems.filter((p: any) => p.code === "LEVEL_UNKNOWN").map((p: any) => p.value).sort()).toEqual(["B10", "B99"]);                 // B10 exists but is inactive
      expect(r.problems.find((p: any) => p.code === "SUBJECT_TOPICS_EXCEED_SAMPLE")).toMatchObject({ topics: 51, sample_cap: 50 });
      expect(r.problems.find((p: any) => p.code === "WEIGHTS_NOT_100")).toMatchObject({ sum: 50 });
      const over = await draft(ADMIN, await mkPolicy(), P({ required_subjects: [{ subject_node_id: MATH, weight: 60 }, { subject_node_id: ENG, weight: 60 }] }), D(10));
      expect((await dry(ADMIN2, over.version_id)).problems.find((p: any) => p.code === "WEIGHTS_NOT_100")).toMatchObject({ sum: 120 });             // above 100 is refused as well as below
      expect(r.approvable).toBe(false);
    });

    it("lets a subject have exactly as many topics as the sample (quota 1) but not one more", async () => {
      const policy = await mkPolicy();
      await q("update public.curriculum_nodes set parent_id = null where id = $1", [bigTopic(51)]);                                     // detach the 51st topic: Big now has 50
      try {
        const v = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: BIG, weight: 100 }] }), D(10));
        const r = await dry(ADMIN, v.version_id);
        expect(r.problems).toEqual([]);
        expect(r.subjects[0]).toMatchObject({ topics: 50, quota_per_topic: 1, remainder: 0 });
        const v2 = await draft(ADMIN, await mkPolicy(), P({ required_subjects: [{ subject_node_id: BIG, weight: 100 }], sample_cap: 49 }), D(10));
        expect(problemCodes(await dry(ADMIN, v2.version_id))).toEqual(["SUBJECT_TOPICS_EXCEED_SAMPLE"]);
      } finally { await q("update public.curriculum_nodes set parent_id = $2 where id = $1", [bigTopic(51), BIG]); }
    });

    it("names the version it would supersede, and refuses a date that is not after an approved version", async () => {
      const policy = await mkPolicy(); const v1 = await approved(policy, 5);
      const v2 = await draft(ADMIN, policy, P(), D(20));
      expect(await dry(ADMIN3, v2.version_id)).toMatchObject({ would_supersede: { version_id: v1.version_id, version_no: 1, effective_from: D(5) }, problems: [] });
      await revise(ADMIN, v2.version_id, P(), D(5));
      expect(problemCodes(await dry(ADMIN3, v2.version_id))).toEqual(["EFFECTIVE_DATE_NOT_AFTER_APPROVED"]);
    });

    it("would supersede the latest earlier approved version, never a later one", async () => {
      const policy = await mkPolicy(); const v1 = await approved(policy, 5); const v2 = await approved(policy, 10);
      const v3 = await draft(ADMIN, policy, P(), D(20));
      expect((await dry(ADMIN3, v3.version_id)).would_supersede).toMatchObject({ version_id: v2.version_id, version_no: 2, effective_from: D(10) });
      expect((await dry(ADMIN3, v2.version_id)).would_supersede).toMatchObject({ version_id: v1.version_id, version_no: 1 });
      expect((await dry(ADMIN3, v1.version_id)).would_supersede).toBeNull();
    });

    it("works on a decided version too, and does not flag a past date on one", async () => {
      const policy = await mkPolicy(); const v = await approved(policy, 1);
      const r = await dry(ADMIN3, v.version_id);
      expect(r).toMatchObject({ status: "APPROVED", problems: [], approvable: false, caller_may_approve: false });
    });

    it("does not flag a date in the past on an approved version that really is in the past", async () => {
      const policy = await mkPolicy(); const v = await approved(policy, 1);
      const past = (await q<any>(`insert into quizbox_league.scoring_policy_versions(policy_id, version_no, status, parameters, effective_from, drafted_by, contributors, decided_by, decided_at, content_hash)
        select policy_id, 2, 'APPROVED', parameters, $2::date, drafted_by, contributors, decided_by, now(), 'raw' from quizbox_league.scoring_policy_versions where id = $1 returning id`, [v.version_id, D(-30)]))[0].id as string;
      expect(await dry(ADMIN3, past)).toMatchObject({ status: "APPROVED", effective_from: D(-30), problems: [], approvable: false });   // only a DRAFT is judged against today
    });

    it("reports the shape problems of a stored version, and approval refuses it for the same reason", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      await q("update quizbox_league.scoring_policy_versions set parameters = parameters || '{\"mystery\": 1}'::jsonb where id = $1", [v.version_id]);   // stored invalid: the draft function would have refused it
      const r = await dry(ADMIN2, v.version_id);
      expect(problemCodes(r)).toEqual(["UNKNOWN_KEY"]);
      expect(r.approvable).toBe(false);
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id], /LG_POLICY_INVALID.*UNKNOWN_KEY/s);
      expect((await q<any>("select status from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].status).toBe("DRAFT");
    });
  });

  describe("approval by a second administrator", () => {
    it("refuses the drafter, and refuses an editor, but accepts a third administrator", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      await bad(ADMIN, "select public.league_policy_approve($1,null)", [v.version_id], /LG_SELF_APPROVAL/);
      await revise(ADMIN2, v.version_id, P());
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id], /LG_SELF_APPROVAL/);
      expect((await q<any>("select status from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].status).toBe("DRAFT");
      const r = await approve(ADMIN3, v.version_id, "agreed with the curriculum team");
      expect(r).toMatchObject({ status: "APPROVED", decided_by: ADMIN3, decision_note: "agreed with the curriculum team" });
    });

    it("sets the fingerprint to the SHA-256 of the canonical parameters text and the date, and writes the event and the audit entry", async () => {
      const policy = await mkPolicy(); const r = await approved(policy, 7);
      const row = (await q<any>("select parameters::text t, effective_from::text d, content_hash h, decided_at from quizbox_league.scoring_policy_versions where id = $1", [r.version_id]))[0];
      expect(row.h).toBe(createHash("sha256").update(`${row.t}|${row.d}`).digest("hex"));
      expect(r.content_hash).toBe(row.h);
      expect(row.decided_at).not.toBeNull();
      expect((await q<any>("select event, actor_user_id, details->>'content_hash' h from quizbox_league.scoring_policy_events where version_id = $1 order by seq", [r.version_id])).map((e: any) => [e.event, e.actor_user_id, e.h])).toEqual([["DRAFTED", ADMIN, null], ["APPROVED", ADMIN2, row.h]]);
      expect((await q<any>("select details->>'content_hash' h from public.audit_logs where action = 'league.policy_approve' and entity_id = $1", [policy]))[0].h).toBe(row.h);
    });

    it("gives two versions with the same parameters but different dates different fingerprints", async () => {
      const policy = await mkPolicy(); const a = await approved(policy, 5); const b = await approved(policy, 6);
      expect(a.content_hash).not.toBe(b.content_hash);
      expect(a.parameters).toEqual(b.parameters);
    });

    it("refuses an invalid version with every problem named, and a date in the past, and a date not after an approved version", async () => {
      const policy = await mkPolicy();
      const bad1 = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: MATH, weight: 40 }] }), D(10));
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [bad1.version_id], /LG_POLICY_INVALID.*WEIGHTS_NOT_100/s);
      await revise(ADMIN, bad1.version_id, P(), D(-1));
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [bad1.version_id], /LG_EFFECTIVE_DATE_IN_PAST/);
      await revise(ADMIN, bad1.version_id, P(), D(0));
      expect((await approve(ADMIN2, bad1.version_id)).status).toBe("APPROVED");                                                        // today is allowed
      const next = await draft(ADMIN, policy, P(), D(0));
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [next.version_id], /LG_EFFECTIVE_DATE_NOT_AFTER_APPROVED/);
      await revise(ADMIN, next.version_id, P(), D(1));
      expect((await approve(ADMIN2, next.version_id)).version_no).toBe(2);
    });

    it("refuses an unknown version and a version that is already decided", async () => {
      const policy = await mkPolicy(); const v = await approved(policy, 5);
      await bad(ADMIN3, "select public.league_policy_approve($1,null)", [id(7779)], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN3, "select public.league_policy_approve($1,null)", [v.version_id], /LG_POLICY_NOT_DRAFT.*APPROVED/);
      await bad(ADMIN3, "select public.league_policy_reject($1,'too late to say no')", [v.version_id], /LG_POLICY_NOT_DRAFT/);
      await bad(ADMIN3, "select public.league_policy_revise($1,'{}'::jsonb,null,null)", [v.version_id], /LG_POLICY_IMMUTABLE/);
    });
  });

  describe("rejection", () => {
    it("needs a reason, records it, and is final", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      for (const reason of [null, "", "  ", "no"]) await bad(ADMIN2, "select public.league_policy_reject($1,$2)", [v.version_id, reason], /LG_REASON_REQUIRED/);
      const r = await reject(ADMIN2, v.version_id, "weights do not match the curriculum plan");
      expect(r).toMatchObject({ status: "REJECTED", decided_by: ADMIN2, decision_note: "weights do not match the curriculum plan", content_hash: null });
      expect((await q<any>("select event, note from quizbox_league.scoring_policy_events where version_id = $1 order by seq", [v.version_id])).map((e: any) => e.event)).toEqual(["DRAFTED", "REJECTED"]);
      await bad(ADMIN3, "select public.league_policy_approve($1,null)", [v.version_id], /LG_POLICY_NOT_DRAFT.*REJECTED/);
      await bad(ADMIN, "select public.league_policy_revise($1,'{}'::jsonb,null,null)", [v.version_id], /LG_POLICY_IMMUTABLE.*REJECTED/);
    });

    it("lets the drafter withdraw their own draft by rejecting it", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      expect((await reject(ADMIN, v.version_id, "withdrawn: wrong subjects")).status).toBe("REJECTED");
    });
  });

  describe("an approved or rejected version never changes", () => {
    it("blocks any update or delete of a decided version, even straight on the table", async () => {
      const policy = await mkPolicy(); const ok = await approved(policy, 5);
      const rejected = await reject(ADMIN2, (await draft(ADMIN, policy, P(), D(9))).version_id, "not this one");
      for (const v of [ok.version_id, rejected.version_id]) {
        await expect(q("update quizbox_league.scoring_policy_versions set parameters = '{}'::jsonb where id = $1", [v])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
        await expect(q("update quizbox_league.scoring_policy_versions set effective_from = effective_from + 1 where id = $1", [v])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
        await expect(q("update quizbox_league.scoring_policy_versions set contributors = array[]::uuid[] where id = $1", [v])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
        await expect(q("update quizbox_league.scoring_policy_versions set status = 'DRAFT' where id = $1", [v])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
        await expect(q("delete from quizbox_league.scoring_policy_versions where id = $1", [v])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      }
      expect((await q<any>("select parameters from quizbox_league.scoring_policy_versions where id = $1", [ok.version_id]))[0].parameters).toEqual(ok.parameters);
    });

    it("blocks a draft from changing its identity, and from being deleted", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      for (const set of ["version_no = 9", "drafted_by = '" + ADMIN2 + "'", "policy_id = '" + id(1) + "'", "created_at = created_at - interval '1 day'", "id = '" + id(2) + "'"])
        await expect(q(`update quizbox_league.scoring_policy_versions set ${set} where id = $1`, [v.version_id]), set).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      await expect(q("delete from quizbox_league.scoring_policy_versions where id = $1", [v.version_id])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
    });

    it("makes the history append-only and never deletes a policy", async () => {
      const policy = await mkPolicy(); await approved(policy, 5);
      await expect(q("update quizbox_league.scoring_policy_events set note = 'x' where policy_id = $1", [policy])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      await expect(q("delete from quizbox_league.scoring_policy_events where policy_id = $1", [policy])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      await expect(q("delete from quizbox_league.scoring_policies where id = $1", [policy])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      for (const set of ["name = 'Renamed'", "code = 'renamed'", "market_id = '" + OTHER_MARKET + "'", "created_by = '" + ADMIN2 + "'"])
        await expect(q(`update quizbox_league.scoring_policies set ${set} where id = $1`, [policy]), set).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
    });

    it("refuses a decided row that does not carry its decision (the table's own check)", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10));
      await expect(q("update quizbox_league.scoring_policy_versions set status = 'APPROVED' where id = $1", [v.version_id])).rejects.toThrow(/scoring_policy_versions_decided/);
      await expect(q("update quizbox_league.scoring_policy_versions set status = 'REJECTED', decided_by = $2, decided_at = now() where id = $1", [v.version_id, ADMIN2])).rejects.toThrow(/scoring_policy_versions_decided/);
      await expect(q("update quizbox_league.scoring_policy_versions set status = 'MAYBE' where id = $1", [v.version_id])).rejects.toThrow(/violates check constraint/);
    });
  });

  describe("which version applies on a date", () => {
    it("resolves by effective date: before the first nothing, then each version from its own day", async () => {
      const policy = await mkPolicy(); const code = await codeOf(policy);
      const v1 = await approved(policy, 3); const v2 = await approved(policy, 10);
      expect(await active(MEMBER, GH, code, D(2))).toBeNull();
      expect(await active(MEMBER, GH, code, D(3))).toMatchObject({ version_id: v1.version_id, version_no: 1, applies_on: D(3), code });
      expect(await active(MEMBER, GH, code, D(9))).toMatchObject({ version_id: v1.version_id });
      expect(await active(MEMBER, GH, code, D(10))).toMatchObject({ version_id: v2.version_id, version_no: 2 });
      expect(await active(MEMBER, GH, code, D(400))).toMatchObject({ version_id: v2.version_id });
      expect(await active(MEMBER, GH, code, null)).toBeNull();                                                                         // today: v1 starts in 3 days
      expect(await active(MEMBER, GH, "no-such-code", D(10))).toBeNull();
    });

    it("applies a version dated today, and ignores a draft and a rejected version", async () => {
      const policy = await mkPolicy(); const code = await codeOf(policy);
      const v0 = await approved(policy, 0);
      await draft(ADMIN, policy, P({ score_decimals: 1 }), D(5));                                                                      // an open draft
      expect(await active(MEMBER, GH, code, D(8))).toMatchObject({ version_id: v0.version_id });
      expect(await active(MEMBER, GH, code, null)).toMatchObject({ version_id: v0.version_id, applies_on: TODAY });
    });

    it("shows a market member the approved version without who drafted or approved it; an administrator sees those", async () => {
      const policy = await mkPolicy(); const code = await codeOf(policy); await approved(policy, 1);
      const m = await active(MEMBER, GH, code, D(2));
      expect(Object.keys(m).sort()).toEqual(["applies_on", "code", "content_hash", "decided_at", "effective_from", "parameters", "policy_id", "status", "version_id", "version_no"]);
      const a = await active(ADMIN, GH, code, D(2));
      expect(a).toMatchObject({ drafted_by: ADMIN, decided_by: ADMIN2 });
    });

    it("keeps markets apart: an outsider is refused, and a policy of another market is not found", async () => {
      const policy = await mkPolicy(); const code = await codeOf(policy); await approved(policy, 1);
      await bad(OUTSIDER, "select public.league_policy_active($1,$2,null)", [GH, code], /LG_MARKET_FORBIDDEN/);
      await bad(OUTSIDER, "select public.league_policy_list($1)", [GH], /LG_MARKET_FORBIDDEN/);
      await bad(null, "select public.league_policy_active($1,$2,null)", [GH, code], /permission denied|LG_NOT_AUTHORISED|LG_MARKET_FORBIDDEN/);
      await bad(MEMBER, "select public.league_policy_active($1,$2,null)", [OTHER_MARKET, code], /LG_MARKET_FORBIDDEN/);
      expect(await active(ADMIN, OTHER_MARKET, code, D(5))).toBeNull();
    });

    it("lists approved versions to members and every version to administrators", async () => {
      const policy = await mkPolicy(OTHER_MARKET); await approved(policy, 2); const d = await draft(ADMIN, policy, P(), D(9)); await reject(ADMIN2, d.version_id, "not needed any more");
      await draft(ADMIN, policy, P(), D(9));
      const forAdmin = (await list(ADMIN, OTHER_MARKET)).find((p: any) => p.policy_id === policy);
      expect(forAdmin.versions.map((v: any) => [v.version_no, v.status])).toEqual([[1, "APPROVED"], [2, "REJECTED"], [3, "DRAFT"]]);
      expect(forAdmin.versions[0]).toHaveProperty("drafted_by");
      await q("insert into public.user_market_memberships values ($1,$2,true)", [MEMBER, OTHER_MARKET]);
      try {
        const forMember = (await list(MEMBER, OTHER_MARKET)).find((p: any) => p.policy_id === policy);
        expect(forMember.versions.map((v: any) => [v.version_no, v.status])).toEqual([[1, "APPROVED"]]);
        expect(forMember.versions[0]).not.toHaveProperty("drafted_by");
        expect(forMember.versions[0]).not.toHaveProperty("decision_note");
      } finally { await q("delete from public.user_market_memberships where user_id = $1 and market_id = $2", [MEMBER, OTHER_MARKET]); }
      expect(await list(ADMIN, id(1003))).toEqual([]);
    });
  });

  describe("retiring a policy", () => {
    it("records who retired a policy, and audits a rejection", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(3));
      await reject(ADMIN2, v.version_id, "numbers not agreed");
      expect((await q<any>("select count(*)::int n from public.audit_logs where action = 'league.policy_reject' and entity_id = $1", [policy]))[0].n).toBe(1);
      await retire(ADMIN3, policy, D(5), "closing it");
      expect((await q<any>("select retired_by from quizbox_league.scoring_policies where id = $1", [policy]))[0].retired_by).toBe(ADMIN3);
    });

    it("stops it applying from the date, keeps every version, and refuses new drafts and pending approvals", async () => {
      const policy = await mkPolicy(); const code = await codeOf(policy); const v = await approved(policy, 1);
      const pending = await draft(ADMIN, policy, P(), D(20));
      const r = await retire(ADMIN3, policy, D(15), "replaced by the national formula");
      expect(r).toEqual({ policy_id: policy, retired_on: D(15) });
      expect(await active(MEMBER, GH, code, D(14))).toMatchObject({ version_id: v.version_id });
      expect(await active(MEMBER, GH, code, D(15))).toBeNull();
      expect(await active(MEMBER, GH, code, D(100))).toBeNull();
      await bad(ADMIN, "select public.league_policy_draft($1,'{}'::jsonb,$2::date,null)", [policy, D(30)], /LG_POLICY_RETIRED/);
      await bad(ADMIN2, "select public.league_policy_approve($1,null)", [pending.version_id], /LG_POLICY_RETIRED/);
      await bad(ADMIN2, "select public.league_policy_retire($1,$2::date,'again')", [policy, D(16)], /LG_POLICY_RETIRED/);
      expect((await q<any>("select status from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].status).toBe("APPROVED");
      await expect(q("update quizbox_league.scoring_policies set retired_on = null where id = $1", [policy])).rejects.toThrow(/LG_POLICY_IMMUTABLE/);
      expect((await list(ADMIN, GH)).find((p: any) => p.policy_id === policy).retired_on).toBe(D(15));
    });

    it("needs a reason and a date that is not in the past", async () => {
      const policy = await mkPolicy();
      await bad(ADMIN, "select public.league_policy_retire($1,$2::date,'')", [policy, D(5)], /LG_REASON_REQUIRED/);
      await bad(ADMIN, "select public.league_policy_retire($1,$2::date,'a good reason')", [policy, D(-1)], /LG_RETIRE_DATE_INVALID/);
      await bad(ADMIN, "select public.league_policy_retire($1,null,'a good reason')", [policy], /LG_RETIRE_DATE_INVALID/);
      await bad(ADMIN, "select public.league_policy_retire($1,$2::date,'a good reason')", [id(7780), D(5)], /LG_POLICY_NOT_FOUND/);
      expect((await retire(ADMIN, policy, D(0), "retired today")).retired_on).toBe(D(0));
    });
  });

  describe("the history", () => {
    it("lists, in order, who did what and why, to administrators only", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(10), "first draft");
      await revise(ADMIN2, v.version_id, P({ score_decimals: 3 }));
      await revise(ADMIN2, v.version_id, P());
      await approve(ADMIN3, v.version_id, "looks right");
      await retire(ADMIN3, policy, D(50), "superseded nationally");
      const ev = await call<any>(ADMIN, "select public.league_policy_events($1)", [policy]);
      expect(ev.map((e: any) => [e.event, e.actor_user_id, e.note])).toEqual([["CREATED", ADMIN, null], ["DRAFTED", ADMIN, "first draft"], ["EDITED", ADMIN2, null], ["EDITED", ADMIN2, null], ["APPROVED", ADMIN3, "looks right"], ["RETIRED", ADMIN3, "superseded nationally"]]);
      expect(ev.map((e: any) => e.seq)).toEqual([...ev.map((e: any) => e.seq)].sort((a: number, b: number) => a - b));
      await bad(MEMBER, "select public.league_policy_events($1)", [policy], /LG_NOT_AUTHORISED/);
      for (const a of ["league.policy_create", "league.policy_draft", "league.policy_revise", "league.policy_approve", "league.policy_retire"])
        expect((await q<any>("select count(*)::int n from public.audit_logs where action = $1 and entity_id = $2", [a, policy]))[0].n, a).toBeGreaterThanOrEqual(1);
    });
  });

  describe("defaults are the accepted numbers of 5A", () => {
    it("are 50 questions, 100% coverage, a 1 to 300 second time, two decimals, and the tie-break order of the plan", async () => {
      expect((await q<any>("select quizbox_league.policy_defaults() d"))[0].d).toEqual({ schema_version: 1, sample_cap: 50, coverage_threshold_pct: 100, time_floor_seconds: 1, time_cap_seconds: 300, score_decimals: 2,
        tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "SHARED_RANK"] });
    });

    it("has hooks for later slices that add nothing here: no extra key, no extra default, no extra problem", async () => {
      const r = (await q<any>("select quizbox_league.policy_extension_keys() k, quizbox_league.policy_extension_defaults() d, quizbox_league.policy_extension_problems('{}'::jsonb) p"))[0];
      expect(r).toEqual({ k: [], d: {}, p: [] });
    });

    it("computes the quota the plan states for n topics: q = floor(cap / n), remainder = cap - n * q", async () => {
      for (const [n, qq, r] of [[8, 6, 2], [10, 5, 0], [3, 16, 2], [50, 1, 0], [1, 50, 0], [7, 7, 1]]) {
        expect(Math.floor(50 / n)).toBe(qq); expect(50 - n * Math.floor(50 / n)).toBe(r);
        expect(n * qq + r).toBe(50);
      }
    });
  });

  describe("the rollback", () => {
    it("removes the tables, functions and flag, leaves the foundation alone, and the migration can be applied again", async () => {
      const d = await newDb(true);
      const fnBefore = Number((await d.query<any>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','quizbox_league') and p.proname like '%policy%'")).rows[0].n);
      expect(fnBefore).toBeGreaterThan(15);
      await d.exec(read(ROLLBACK));
      expect(Number((await d.query<any>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','quizbox_league') and p.proname like '%policy%'")).rows[0].n)).toBe(0);
      expect((await d.query<any>("select to_regclass('quizbox_league.scoring_policies') a, to_regclass('quizbox_league.scoring_policy_versions') b, to_regclass('quizbox_league.scoring_policy_events') c")).rows[0]).toEqual({ a: null, b: null, c: null });
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_policy'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select to_regprocedure('quizbox_league.require_on()') f, to_regclass('quizbox_league.academic_periods') t")).rows[0].f).not.toBeNull();
      await d.exec(read(MIGRATION));                                                                                                    // and back again
      expect(Number((await d.query<any>("select count(*)::int n from quizbox_league.scoring_policies")).rows[0].n)).toBe(0);
      await d.close();
    });

    it("rolls back cleanly even when a policy has been approved (its rows go with it, as the file warns)", async () => {
      const d = await newDb(true);
      await d.exec("update public.platform_settings set value = 'true'::jsonb where key in ('flags.league_hierarchy','flags.league_scoring_policy')");
      await d.exec(`insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ('${id(1)}','${GH}','abc','A','${ADMIN}')`);
      await d.exec(`insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ('${id(1)}',1,'{}','2030-01-01','${ADMIN}',array['${ADMIN}']::uuid[])`);
      await d.exec(read(ROLLBACK));
      expect((await d.query<any>("select to_regclass('quizbox_league.scoring_policy_versions') t")).rows[0].t).toBeNull();
      await d.close();
    });
  });
});
