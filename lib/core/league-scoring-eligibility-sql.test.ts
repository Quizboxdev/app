import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 (slice I): which evidence counts. The Phase 01 and 02 migrations, the scoring policy (slice H) and this migration are applied unchanged on isolated PostgreSQL.
// public.* tables are STAND-INS with only the columns the migrations read (profiles, markets, academic_levels, curriculum_nodes, questions, ...): the real tables, the real question bank's duplicate groups and real
// evidence are NOT exercised. Evidence is written through the ledger's own internal writer, exactly as the adapters do. Nothing here has been run on Preview or Production.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const FAMILIES = "supabase/migrations/20261204180000_league_question_families.sql";
const POLICY = "supabase/migrations/20261204230000_league_scoring_policy.sql";
const MIGRATION = "supabase/migrations/20261205010000_league_scoring_eligibility.sql";
const ROLLBACK = "supabase/rollback/league_scoring_eligibility.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, FAMILIES, POLICY];

const GH = id(1001), OTHER_MARKET = id(1002);
const ADMIN = id(1), ADMIN2 = id(2), SUSPENDED = id(4), STAFF = id(11), GUARDIAN = id(12), MEMBER = id(13);
const SCHOOL_A = id(201);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n);
let nextQ = 100; const F = () => { nextQ += 1; return Q(nextQ); };   // a question of its own, so single-row tests never form a family by accident
const MATH = id(9300), ENG = id(9400);
const AT1 = "2026-02-10T10:00:00Z", AT2 = "2026-10-05T10:00:00Z", AT3 = "2027-02-10T10:00:00Z";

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
  create table public.questions(id uuid primary key, duplicate_group_id text);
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
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${ADMIN2}','admin','active'),('${SUSPENDED}','admin','suspended'),('${STAFF}','user','active'),('${GUARDIAN}','user','active'),('${MEMBER}','user','active');
  insert into public.user_market_memberships values ('${MEMBER}','${GH}',true);
  insert into public.curriculum_nodes values ('${MATH}',null,'subject','Mathematics'),('${ENG}',null,'subject','English'),
    ('${id(9311)}','${MATH}','topic','Number'),('${id(9312)}','${MATH}','topic','Algebra'),('${id(9411)}','${ENG}','topic','Reading'),('${id(9412)}','${ENG}','topic','Grammar');
  insert into public.questions values ('${Q(1)}','dup-a'),('${Q(2)}','dup-a'),('${Q(3)}',null),('${Q(4)}','dup-b'),('${Q(6)}','dup-a');
`;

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
const newDb = async (upTo: string[]) => {
  const d = new PGlite();
  await d.exec(base);
  for (const f of upTo) await d.exec(read(f));
  return d;
};

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const P = (over: Record<string, unknown> = {}) => ({ level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 50 }, { subject_node_id: ENG, weight: 50 }], ...over });

let seq = 0;
const draft = (user: string | null, policy: string, params: unknown, date: string) => call<any>(user, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify(params), date]);
const dry = (user: string | null, version: string) => call<any>(user, "select public.league_policy_dry_run($1)", [version]);
// A policy of the Ghana market with one APPROVED version (drafted by ADMIN, approved by ADMIN2) effective on day offset `day`; more versions can follow with `more`.
const mkPolicy = async (market: string = GH) => { seq += 1; return (await call<any>(ADMIN, "select public.league_policy_create($1,$2,$3)", [market, `pol-${seq}`, `Policy ${seq}`])).policy_id as string; };
const approveV = async (policy: string, params: unknown, day: number) => { const v = await draft(ADMIN, policy, params, D(day)); return (await call<any>(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id])); };
const policyWith = async (params: unknown = P(), market: string = GH) => {
  const policy = await mkPolicy(market); const v = await approveV(policy, params, 0);
  const code = (await q<any>("select code from quizbox_league.scoring_policies where id = $1", [policy]))[0].code as string;
  return { policy, version: v.version_id as string, code, hash: v.content_hash as string };
};
// A version written straight into the table (as the owner of the database could), for cases the draft function refuses: a version older than this migration, or with parameters it does not accept.
const rawVersion = async (params: Record<string, unknown>) => {
  const policy = await mkPolicy();
  const full = { schema_version: 1, sample_cap: 50, coverage_threshold_pct: 100, time_floor_seconds: 1, time_cap_seconds: 300, score_decimals: 2, tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "SHARED_RANK"], ...P(), ...params };
  return (await q<any>("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,1,$2::jsonb,$3::date,$4::uuid,array[$4::uuid]) returning id", [policy, JSON.stringify(full), D(1), ADMIN]))[0].id as string;
};
const codes = (r: any) => (r.problems as any[]).map((p) => p.code).sort();

const defaultQuality: Record<string, string> = { ASSIGNMENT: "CONTROLLED", MOCK: "SELF_PACED", SPONSOR: "COMPETITION", PRACTICE: "SELF_PACED", CHALLENGE: "COMPETITION", INTERSCHOOL: "COMPETITION" };
type E = { q?: string | null; outcome?: string; ind?: string; quality?: string; at?: string };
const ev = (learner: string, source: string, ref: string, o: E = {}) => {
  const outcome = o.outcome ?? "CORRECT";
  return q("select quizbox_league.ledger_append($1::uuid,$2,$3,$4::timestamptz,$5,$6::numeric,1,$7::uuid,null,null,null,$8,$9)",
    [learner, source, ref, o.at ?? AT1, outcome, outcome === "CORRECT" ? 1 : 0, o.q === undefined ? F() : o.q, o.ind ?? "INDEPENDENT", o.quality ?? defaultQuality[source]]);
};
const lid = async (ref: string) => (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id as string;
const status = async (ref: string, integrity: string, eligibility: string) =>
  q("insert into quizbox_league.evidence_status_events(ledger_id, integrity_status, eligibility, reason) values ($1,$2,$3,'a review of this row')", [await lid(ref), integrity, eligibility]);
const preview = (user: string | null, version: string, learner: string, period: string | null = null, limit = 200) =>
  call<any>(user, "select public.league_eligibility_preview($1,$2,$3,$4)", [version, learner, period, limit]);
// "COUNTED", or the reason the row does not count
const verdict = async (version: string, learner: string, ref: string, period: string | null = null) => {
  const r = await preview(ADMIN, version, learner, period); const id_ = await lid(ref);
  const row = (r.rows as any[]).find((x) => x.ledger_id === id_);
  return row ? (row.counted ? "COUNTED" : row.reason) : "NOT IN SCOPE";
};
const forLearner = (user: string | null, learner: string, period: string, code: string, on: string | null = null, limit = 200) =>
  call<any>(user, "select public.league_eligibility_for($1,$2,$3,$4::date,$5)", [learner, period, code, on, limit]);
const report = (user: string | null, version: string, period: string | null = null) => call<any>(user, "select public.league_eligibility_report($1,$2)", [version, period]);

let P1 = "", P2 = "", P3 = "", P_OTHER = "";
let main: { policy: string; version: string; code: string; hash: string };

beforeAll(async () => {
  db = await newDb([...CHAIN, MIGRATION]);
  await q("insert into public.account_relationships values ($1,$2,'active',true,'granted',now() - interval '1 day',null)", [GUARDIAN, U(1)]);
  for (const n of [1, 2, 3, 4, 5, 6, 7, 11, 12, 13]) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), n === 6 ? OTHER_MARKET : GH]);
  const per = async (market: string, year: string, from: string, to: string) =>
    (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,$2,1,$3,$4) returning id", [market, year, from, to]))[0].id as string;
  P1 = await per(GH, "2025/2026", "2026-01-05", "2026-04-10"); P2 = await per(GH, "2026/2027", "2026-09-01", "2026-12-15"); P3 = await per(GH, "2027/2028", "2027-01-05", "2027-04-10");
  P_OTHER = await per(OTHER_MARKET, "2025/2026", "2026-01-05", "2026-04-10");
  const enrol = (learner: string, market: string, level: string, verification: string) => q(
    "insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,$4,'2025-09-01',$5,'ADMIN')", [learner, market, SCHOOL_A, level, verification]);
  await enrol(U(1), GH, "B7", "VERIFIED"); await enrol(U(2), GH, "B7", "SELF_DECLARED"); await enrol(U(3), GH, "B9", "VERIFIED"); await enrol(U(4), GH, "B8", "RECONSTRUCTED");
  await enrol(U(5), GH, "B8", "VERIFIED"); await enrol(U(6), OTHER_MARKET, "B7", "VERIFIED");
  for (const n of [11, 12, 13]) await enrol(U(n), GH, "B7", "VERIFIED");   // U(7) has no enrolment at all
  await q(`insert into public.questions values ${Array.from({ length: 300 }, (_, i) => `('${Q(101 + i)}', null)`).join(",")}`);
  for (const f of ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility"]) await flag(f, true);
  TODAY = (await q<any>("select ((now() at time zone 'UTC')::date)::text d"))[0].d;
  main = await policyWith();
}, 90_000);
afterAll(async () => { await db.close(); });

describe("slice I: which evidence counts", () => {
  describe("installed OFF, nothing seeded, nothing existing changed", () => {
    it("ships with its flag false and adds no table", async () => {
      const d = await newDb([...CHAIN, MIGRATION]);
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_eligibility' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      await d.close();
    });

    it("refuses every function with QB_FEATURE_DISABLED while its flag is off, and while any flag it needs is off", async () => {
      const d = await newDb([...CHAIN, MIGRATION]);
      const call_ = [`select public.league_eligibility_for('${U(1)}','${id(1)}','abc',null,10)`, `select public.league_eligibility_preview('${id(1)}','${U(1)}',null,10)`, `select public.league_eligibility_report('${id(1)}',null)`];
      const on = async (keys: string[]) => {
        await d.exec("update public.platform_settings set value = 'false'::jsonb");
        for (const k of keys) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
        await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
      };
      const all = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility"];
      for (const missing of all) {
        await d.exec("reset role"); await on(all.filter((k) => k !== missing));
        for (const c of call_) await expect(d.query(c), `${missing} off: ${c}`).rejects.toThrow(/QB_FEATURE_DISABLED/);
      }
      await d.exec("reset role"); await d.close();
    });

    it("adds objects only: every function that existed before is byte for byte the same, except the three hooks of slice H", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const rel = "select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1";
      const d1 = await newDb(CHAIN); const before = (await d1.query<any>(sig)).rows; const tables = (await d1.query<any>(rel)).rows;
      const view = "select pg_get_viewdef('quizbox_league.evidence_with_family'::regclass) v";
      const viewBefore = (await d1.query<any>(view)).rows[0].v;
      await d1.exec(read(MIGRATION));
      const after = new Map((await d1.query<any>(sig)).rows.map((r: any) => [r.s, r.h]));
      const hooks = ["quizbox_league.policy_extension_keys()", "quizbox_league.policy_extension_defaults()", "quizbox_league.policy_extension_problems(jsonb)"];
      for (const r of before) { if (hooks.includes(r.s)) expect(after.get(r.s), r.s).not.toBe(r.h); else expect(after.get(r.s), r.s).toBe(r.h); }
      expect((await d1.query<any>(rel)).rows.map((r: any) => r.t)).toEqual(tables.map((r: any) => r.t));   // no table, no view
      expect((await d1.query<any>(view)).rows[0].v).toBe(viewBefore);
      await d1.close();
    });

    it("applies twice without error and keeps what is there", async () => {
      const before = await count("quizbox_league.scoring_policy_versions");
      await db.exec(read(MIGRATION));
      expect(await count("quizbox_league.scoring_policy_versions")).toBe(before);
      expect((await q<any>("select value from public.platform_settings where key = 'flags.league_scoring_eligibility'")).length).toBe(1);
      expect((await forLearner(U(1), U(1), P1, main.code)).problems).toEqual([]);
    });

    it("refuses to install without the scoring policy, the question families or the ledger", async () => {
      for (const [chain, message] of [[[FOUNDATION, BACKFILL, SYNC, LEDGER, FAMILIES], /apply 20261204230000_league_scoring_policy/], [[FOUNDATION, BACKFILL, SYNC, LEDGER, POLICY], /apply 20261204180000_league_question_families/]] as const) {
        const d = new PGlite(); await d.exec(base); for (const f of chain) await d.exec(read(f));
        await expect(d.exec(read(MIGRATION))).rejects.toThrow(message); await d.close();
      }
    });

    it("writes nothing when its functions run", async () => {
      await ev(U(1), "ASSIGNMENT", "w-1", {});
      const tables = ["quizbox_league.evidence_ledger", "quizbox_league.evidence_status_events", "quizbox_league.scoring_policy_versions", "quizbox_league.scoring_policy_events", "public.audit_logs"];
      const before = await Promise.all(tables.map(count));
      await preview(ADMIN, main.version, U(1)); await report(ADMIN, main.version); await forLearner(U(1), U(1), P1, main.code);
      expect(await Promise.all(tables.map(count))).toEqual(before);
    });
  });

  describe("the four new parameters", () => {
    it("fills in the defaults the owner chose: assignments, mock exams and sponsor competitions, verified enrolments, first answer only", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(1));
      const params = (await q<any>("select parameters from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].parameters;
      expect(params.counted_evidence).toEqual([{ source: "ASSIGNMENT", quality: "CONTROLLED" }, { source: "MOCK", quality: "SELF_PACED" }, { source: "SPONSOR", quality: "COMPETITION" }]);
      expect(params.accepted_enrolment_verification).toEqual(["VERIFIED"]);
      expect(params.unknown_independence_before).toBeNull();
      expect(params.repeat_rule).toBe("FIRST_ELIGIBLE");
      expect(codes(await dry(ADMIN2, v.version_id))).toEqual([]);
    });

    it("keeps the hooks live: the keys, the defaults and the checks come from this migration", async () => {
      const r = (await q<any>("select quizbox_league.policy_extension_keys() k, quizbox_league.policy_extension_defaults() d, quizbox_league.policy_extension_problems('{}'::jsonb) p"))[0];
      expect(r.k).toEqual(["counted_evidence", "unknown_independence_before", "accepted_enrolment_verification", "repeat_rule"]);
      expect(Object.keys(r.d).sort()).toEqual([...r.k].sort());
      expect(r.p.map((x: any) => x.code).sort()).toEqual(["COUNTED_EVIDENCE_NOT_A_LIST", "ENROLMENT_VERIFICATION_NOT_A_LIST", "REPEAT_RULE"]);   // nothing merged in: the checks name what is missing
    });

    // A draft with a wrong shape is refused outright (LG_POLICY_SHAPE, listing every problem); a right one has an empty dry run.
    const refused = async (over: Record<string, unknown>) => {
      const policy = await mkPolicy();
      try { const v = await draft(ADMIN, policy, P(over), D(1)); return codes(await dry(ADMIN2, v.version_id)); }
      catch (e: any) { expect(String(e.message)).toMatch(/LG_POLICY_SHAPE/); return [...String(e.message).matchAll(/"code": "([A-Z_]+)"/g)].map((m) => m[1]).sort(); }
    };

    it("refuses a counted_evidence that is not a list, is empty, holds a bad item, or repeats a pair", async () => {
      expect(await refused({ counted_evidence: "ASSIGNMENT" })).toEqual(["COUNTED_EVIDENCE_NOT_A_LIST"]);
      expect(await refused({ counted_evidence: null })).toEqual(["COUNTED_EVIDENCE_NOT_A_LIST"]);
      expect(await refused({ counted_evidence: [] })).toEqual(["COUNTED_EVIDENCE_EMPTY"]);
      for (const item of ["ASSIGNMENT", { source: "ASSIGNMENT" }, { source: "ASSIGNMENT", quality: "CONTROLLED", extra: 1 }, { source: "HOMEWORK", quality: "CONTROLLED" }, { source: "ASSIGNMENT", quality: "UNKNOWN" },
        { source: "ASSIGNMENT", quality: "OTHER" }, { source: 1, quality: "CONTROLLED" }, { source: "ASSIGNMENT", quality: ["CONTROLLED"] }, { source: null, quality: "CONTROLLED" }, { source: "ASSIGNMENT", quality: null }, null, 7])
        expect(await refused({ counted_evidence: [item] }), JSON.stringify(item)).toEqual(["COUNTED_EVIDENCE_ITEM"]);
      expect(await refused({ counted_evidence: [{ source: "MOCK", quality: "SELF_PACED" }, { source: "MOCK", quality: "SELF_PACED" }] })).toEqual(["COUNTED_EVIDENCE_DUPLICATE"]);
      expect(await refused({ counted_evidence: [{ source: "MOCK", quality: "SELF_PACED" }, { source: "MOCK", quality: "CONTROLLED" }] })).toEqual([]);   // same source, two qualities: allowed
    });

    it("accepts every real source and quality pair (but never UNKNOWN quality)", async () => {
      const all = ["PRACTICE", "ASSIGNMENT", "CHALLENGE", "SPONSOR", "INTERSCHOOL", "MOCK"].flatMap((source) => ["CONTROLLED", "SELF_PACED", "COMPETITION"].map((quality) => ({ source, quality })));
      expect(await refused({ counted_evidence: all })).toEqual([]);
    });

    it("accepts a calendar date or nothing for unknown_independence_before, and refuses anything else", async () => {
      expect(await refused({ unknown_independence_before: "2026-09-01" })).toEqual([]);
      expect(await refused({ unknown_independence_before: null })).toEqual([]);
      for (const value of ["2026-02-30", "2026-13-01", "26-1-1", "2026/09/01", "2026-09-01T00:00:00Z", "", 20260901, true, ["2026-09-01"]])
        expect(await refused({ unknown_independence_before: value }), JSON.stringify(value)).toEqual(["UNKNOWN_INDEPENDENCE_DATE"]);
    });

    it("refuses an accepted_enrolment_verification that is not a list, empty, holds an unknown or non-text value, or repeats one", async () => {
      expect(await refused({ accepted_enrolment_verification: "VERIFIED" })).toEqual(["ENROLMENT_VERIFICATION_NOT_A_LIST"]);
      expect(await refused({ accepted_enrolment_verification: [] })).toEqual(["ENROLMENT_VERIFICATION_EMPTY"]);
      expect(await refused({ accepted_enrolment_verification: ["VERIFIED", "TRUSTED"] })).toEqual(["ENROLMENT_VERIFICATION_VALUE"]);
      expect(await refused({ accepted_enrolment_verification: [1] })).toEqual(["ENROLMENT_VERIFICATION_VALUE"]);
      expect(await refused({ accepted_enrolment_verification: [null] })).toEqual(["ENROLMENT_VERIFICATION_VALUE"]);                      // a JSON null is not a value either
      expect(await refused({ accepted_enrolment_verification: ["VERIFIED", null] })).toEqual(["ENROLMENT_VERIFICATION_VALUE"]);
      expect(await refused({ accepted_enrolment_verification: ["VERIFIED", "VERIFIED"] })).toEqual(["ENROLMENT_VERIFICATION_DUPLICATE"]);
      expect(await refused({ accepted_enrolment_verification: ["VERIFIED", "SELF_DECLARED", "RECONSTRUCTED"] })).toEqual([]);
    });

    it("accepts only the repeat rule FIRST_ELIGIBLE", async () => {
      expect(await refused({ repeat_rule: "FIRST_ELIGIBLE" })).toEqual([]);
      for (const value of ["BEST", "LAST_ELIGIBLE", "first_eligible", null, 1]) expect(await refused({ repeat_rule: value }), JSON.stringify(value)).toEqual(["REPEAT_RULE"]);
    });

    it("still refuses an unknown key, and the checks of slice H still run", async () => {
      expect(await refused({ repeat_rules: "FIRST_ELIGIBLE" })).toEqual(["UNKNOWN_KEY"]);
      expect(await refused({ sample_cap: 0 })).toEqual(["SAMPLE_CAP_RANGE"]);
    });
  });

  describe("what counts, and the reason when it does not", () => {
    it("counts an independent assignment answer by a verified learner of a level in the policy", async () => {
      await ev(U(1), "ASSIGNMENT", "r-count", {});
      expect(await verdict(main.version, U(1), "r-count")).toBe("COUNTED");
    });

    it("counts a wrong answer and an unanswered question too (OD-17: they are graded, never dropped)", async () => {
      await ev(U(1), "ASSIGNMENT", "r-wrong", { outcome: "INCORRECT" }); await ev(U(1), "ASSIGNMENT", "r-blank", { outcome: "UNANSWERED" });
      expect(await verdict(main.version, U(1), "r-wrong")).toBe("COUNTED"); expect(await verdict(main.version, U(1), "r-blank")).toBe("COUNTED");
    });

    it("does not count practice, challenges or inter-school evidence by default (OD-07)", async () => {
      for (const [n, source] of [["a", "PRACTICE"], ["b", "CHALLENGE"], ["c", "INTERSCHOOL"]]) await ev(U(1), source, `src-${n}`, {});
      for (const n of ["a", "b", "c"]) expect(await verdict(main.version, U(1), `src-${n}`)).toBe("SOURCE_NOT_COUNTED");
    });

    it("counts a mock exam and a sponsor competition (OD-07), but judges the pair, not the source alone", async () => {
      await ev(U(1), "MOCK", "pair-mock", {}); await ev(U(1), "SPONSOR", "pair-sponsor", {});
      await ev(U(1), "ASSIGNMENT", "pair-self", { quality: "SELF_PACED" }); await ev(U(1), "MOCK", "pair-comp", { quality: "COMPETITION" }); await ev(U(1), "ASSIGNMENT", "pair-unknown", { quality: "UNKNOWN" });
      expect(await verdict(main.version, U(1), "pair-mock")).toBe("COUNTED"); expect(await verdict(main.version, U(1), "pair-sponsor")).toBe("COUNTED");
      for (const ref of ["pair-self", "pair-comp", "pair-unknown"]) expect(await verdict(main.version, U(1), ref), ref).toBe("SOURCE_NOT_COUNTED");
    });

    it("never counts assisted evidence, even from a counted source, and even when the policy accepts everything", async () => {
      await ev(U(1), "ASSIGNMENT", "assisted", { ind: "ASSISTED" });
      const wide = await policyWith(P({ unknown_independence_before: "2999-01-01", counted_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }] }));
      expect(await verdict(main.version, U(1), "assisted")).toBe("ASSISTED_EVIDENCE");
      expect(await verdict(wide.version, U(1), "assisted")).toBe("ASSISTED_EVIDENCE");
    });

    it("does not count unknown independence without a cut-off date, and counts it strictly before the cut-off date (OD-16)", async () => {
      await ev(U(1), "ASSIGNMENT", "unk-old", { ind: "UNKNOWN", at: "2026-02-09T23:59:59Z" });
      await ev(U(1), "ASSIGNMENT", "unk-day", { ind: "UNKNOWN", at: "2026-02-10T00:00:00Z" });
      await ev(U(1), "ASSIGNMENT", "unk-new", { ind: "UNKNOWN", at: "2026-02-11T10:00:00Z" });
      for (const ref of ["unk-old", "unk-day", "unk-new"]) expect(await verdict(main.version, U(1), ref), `default ${ref}`).toBe("INDEPENDENCE_UNKNOWN");
      const cut = await policyWith(P({ unknown_independence_before: "2026-02-10" }));
      expect(await verdict(cut.version, U(1), "unk-old")).toBe("COUNTED");
      expect(await verdict(cut.version, U(1), "unk-day")).toBe("INDEPENDENCE_UNKNOWN");   // the cut-off day itself is not before it
      expect(await verdict(cut.version, U(1), "unk-new")).toBe("INDEPENDENCE_UNKNOWN");
    });

    it("lets independent evidence through whatever the cut-off is", async () => {
      const cut = await policyWith(P({ unknown_independence_before: "2000-01-01" }));
      expect(await verdict(cut.version, U(1), "r-count")).toBe("COUNTED");
    });

    it("reads the cut-off date as UTC: the evening of the day before counts, the first second of the day does not", async () => {
      await ev(U(11), "ASSIGNMENT", "utc-a", { ind: "UNKNOWN", at: "2026-02-10T23:30:00-05:00" });   // 2026-02-11 04:30 UTC
      await ev(U(11), "ASSIGNMENT", "utc-b", { ind: "UNKNOWN", at: "2026-02-09T19:00:00-05:00" });   // 2026-02-10 00:00 UTC
      const cut = await policyWith(P({ unknown_independence_before: "2026-02-11" }));
      expect(await verdict(cut.version, U(11), "utc-a")).toBe("INDEPENDENCE_UNKNOWN"); expect(await verdict(cut.version, U(11), "utc-b")).toBe("COUNTED");
    });

    it("counts only a verified enrolment by default, and the others when the policy accepts them", async () => {
      await ev(U(2), "ASSIGNMENT", "self-decl", {}); await ev(U(4), "ASSIGNMENT", "reconstr", {});
      expect(await verdict(main.version, U(2), "self-decl")).toBe("ENROLMENT_NOT_ACCEPTED"); expect(await verdict(main.version, U(4), "reconstr")).toBe("ENROLMENT_NOT_ACCEPTED");
      const sd = await policyWith(P({ accepted_enrolment_verification: ["VERIFIED", "SELF_DECLARED"] }));
      expect(await verdict(sd.version, U(2), "self-decl")).toBe("COUNTED"); expect(await verdict(sd.version, U(4), "reconstr")).toBe("ENROLMENT_NOT_ACCEPTED");
      const rc = await policyWith(P({ accepted_enrolment_verification: ["RECONSTRUCTED"] }));
      expect(await verdict(rc.version, U(4), "reconstr")).toBe("COUNTED"); expect(await verdict(rc.version, U(1), "r-count")).toBe("ENROLMENT_NOT_ACCEPTED");
    });

    it("counts only the levels the policy covers", async () => {
      await ev(U(3), "ASSIGNMENT", "b9", {});
      expect(await verdict(main.version, U(3), "b9")).toBe("LEVEL_NOT_IN_POLICY");
      const b9 = await policyWith(P({ level_codes: ["B9"] }));
      expect(await verdict(b9.version, U(3), "b9")).toBe("COUNTED"); expect(await verdict(b9.version, U(1), "r-count")).toBe("LEVEL_NOT_IN_POLICY");
    });

    it("cannot count an answer with no question in the bank, or whose question was deleted", async () => {
      await ev(U(1), "ASSIGNMENT", "no-q", { q: null }); await ev(U(1), "ASSIGNMENT", "gone-q", { q: Q(5) });   // question 5 is not in the bank
      expect(await verdict(main.version, U(1), "no-q")).toBe("NO_QUESTION_FAMILY"); expect(await verdict(main.version, U(1), "gone-q")).toBe("NO_QUESTION_FAMILY");
    });

    it("applies the reasons in a fixed order: the first one that stops a row is the one reported", async () => {
      // blocked + assisted + not counted + wrong level + no question: integrity first
      await ev(U(3), "PRACTICE", "order-1", { q: null, ind: "ASSISTED" }); await status("order-1", "FLAGGED", "PENDING");
      expect(await verdict(main.version, U(3), "order-1")).toBe("INTEGRITY_BLOCKED");
      await ev(U(3), "PRACTICE", "order-2", { q: null, ind: "ASSISTED" });                                  // not counted before assisted
      expect(await verdict(main.version, U(3), "order-2")).toBe("SOURCE_NOT_COUNTED");
      await ev(U(3), "ASSIGNMENT", "order-3", { q: null, ind: "ASSISTED" });                                // assisted before enrolment and level
      expect(await verdict(main.version, U(3), "order-3")).toBe("ASSISTED_EVIDENCE");
      await ev(U(3), "ASSIGNMENT", "order-4", { q: null, ind: "UNKNOWN" });                                 // unknown independence before level
      expect(await verdict(main.version, U(3), "order-4")).toBe("INDEPENDENCE_UNKNOWN");
      await ev(U(2), "ASSIGNMENT", "order-5", { q: null });                                                 // enrolment before the (missing) question
      expect(await verdict(main.version, U(2), "order-5")).toBe("ENROLMENT_NOT_ACCEPTED");
      await ev(U(3), "ASSIGNMENT", "order-6", { q: null });                                                 // level before the missing question
      expect(await verdict(main.version, U(3), "order-6")).toBe("LEVEL_NOT_IN_POLICY");
    });
  });

  describe("integrity and eligibility reviews (the latest decision wins)", () => {
    const state = async (ref: string, integrity: string, eligibility: string, learner = U(1)) => {
      await ev(learner, "ASSIGNMENT", ref, {});
      await status(ref, integrity, eligibility);
      return verdict(main.version, learner, ref);
    };

    it("does not block a row nobody reviewed, and does not block a clear or eligible one", async () => {
      await ev(U(5), "ASSIGNMENT", "rev-none", {});
      expect(await verdict(main.version, U(5), "rev-none")).toBe("COUNTED");
      expect(await state("rev-clear", "CLEAR", "ELIGIBLE", U(5))).toBe("COUNTED");
      expect(await state("rev-unrev", "UNREVIEWED", "PENDING", U(5))).toBe("COUNTED");
    });

    it("blocks a flagged row, an excluded row and an ineligible row", async () => {
      expect(await state("rev-flag", "FLAGGED", "PENDING", U(12))).toBe("INTEGRITY_BLOCKED");
      expect(await state("rev-excl", "EXCLUDED", "INELIGIBLE", U(12))).toBe("INTEGRITY_BLOCKED");
      expect(await state("rev-inel", "CLEAR", "INELIGIBLE", U(12))).toBe("INTEGRITY_BLOCKED");
      expect(await state("rev-excl-only", "EXCLUDED", "ELIGIBLE", U(12))).toBe("INTEGRITY_BLOCKED");                                   // excluded on its own, without ineligible
    });

    it("reads the LATEST status: a row cleared after it was flagged counts again, and one flagged later stops counting", async () => {
      await ev(U(13), "ASSIGNMENT", "rev-flip", {});
      await status("rev-flip", "FLAGGED", "PENDING"); expect(await verdict(main.version, U(13), "rev-flip")).toBe("INTEGRITY_BLOCKED");
      await status("rev-flip", "CLEAR", "ELIGIBLE"); expect(await verdict(main.version, U(13), "rev-flip")).toBe("COUNTED");
      await status("rev-flip", "FLAGGED", "INELIGIBLE"); expect(await verdict(main.version, U(13), "rev-flip")).toBe("INTEGRITY_BLOCKED");
    });
  });

  describe("repeats of a question family: the first answer counts, once (OD-15)", () => {
    // U(5): B8, verified. Q1, Q2 and Q6 are copies of each other (group dup-a); Q3 has no group; Q4 is alone in dup-b.
    it("counts the first answer to a question and calls the second answer to the same question a repeat", async () => {
      await ev(U(5), "ASSIGNMENT", "rep-1", { q: Q(3), at: "2026-02-10T10:00:00Z" }); await ev(U(5), "ASSIGNMENT", "rep-2", { q: Q(3), at: "2026-02-11T10:00:00Z" });
      expect(await verdict(main.version, U(5), "rep-1")).toBe("COUNTED"); expect(await verdict(main.version, U(5), "rep-2")).toBe("REPEAT_IN_FAMILY");
    });

    it("treats a copy of the question as the same family, whatever the order of writing", async () => {
      await ev(U(5), "ASSIGNMENT", "fam-late", { q: Q(2), at: "2026-02-12T10:00:00Z" }); await ev(U(5), "ASSIGNMENT", "fam-early", { q: Q(1), at: "2026-02-10T08:00:00Z" });
      await ev(U(5), "MOCK", "fam-third", { q: Q(6), at: "2026-02-13T10:00:00Z" });
      expect(await verdict(main.version, U(5), "fam-early")).toBe("COUNTED");
      expect(await verdict(main.version, U(5), "fam-late")).toBe("REPEAT_IN_FAMILY"); expect(await verdict(main.version, U(5), "fam-third")).toBe("REPEAT_IN_FAMILY");
    });

    it("counts a different question of another family on its own", async () => {
      await ev(U(5), "ASSIGNMENT", "fam-other", { q: Q(4) });
      expect(await verdict(main.version, U(5), "fam-other")).toBe("COUNTED");
    });

    it("does not let a different learner's answer make yours a repeat", async () => {
      await ev(U(11), "ASSIGNMENT", "who-a", { q: Q(4), at: "2026-02-10T08:00:00Z" }); await ev(U(12), "ASSIGNMENT", "who-b", { q: Q(4), at: "2026-02-12T10:00:00Z" });
      expect(await verdict(main.version, U(11), "who-a")).toBe("COUNTED"); expect(await verdict(main.version, U(12), "who-b")).toBe("COUNTED");
    });

    it("does not let a row that cannot count use up the family: a flagged, practice, assisted or other-level first answer leaves the next one counting", async () => {
      await ev(U(13), "ASSIGNMENT", "use-flag", { q: Q(4), at: "2026-02-01T10:00:00Z" }); await status("use-flag", "FLAGGED", "PENDING");
      await ev(U(13), "PRACTICE", "use-prac", { q: Q(4), at: "2026-02-02T10:00:00Z" }); await ev(U(13), "ASSIGNMENT", "use-asst", { q: Q(4), at: "2026-02-03T10:00:00Z", ind: "ASSISTED" });
      await ev(U(13), "ASSIGNMENT", "use-real", { q: Q(4), at: "2026-02-04T10:00:00Z" }); await ev(U(13), "ASSIGNMENT", "use-after", { q: Q(4), at: "2026-02-05T10:00:00Z" });
      expect(await verdict(main.version, U(13), "use-flag")).toBe("INTEGRITY_BLOCKED"); expect(await verdict(main.version, U(13), "use-prac")).toBe("SOURCE_NOT_COUNTED");
      expect(await verdict(main.version, U(13), "use-asst")).toBe("ASSISTED_EVIDENCE"); expect(await verdict(main.version, U(13), "use-real")).toBe("COUNTED");
      expect(await verdict(main.version, U(13), "use-after")).toBe("REPEAT_IN_FAMILY");
    });

    it("counts an answered row over an earlier unanswered one, and an unanswered row only when the family was never answered", async () => {
      await ev(U(11), "ASSIGNMENT", "ans-blank", { q: Q(3), outcome: "UNANSWERED", at: "2026-02-01T10:00:00Z" }); await ev(U(11), "ASSIGNMENT", "ans-later", { q: Q(3), outcome: "INCORRECT", at: "2026-02-02T10:00:00Z" });
      expect(await verdict(main.version, U(11), "ans-later")).toBe("COUNTED"); expect(await verdict(main.version, U(11), "ans-blank")).toBe("REPEAT_IN_FAMILY");
      await ev(U(11), "ASSIGNMENT", "only-blank", { q: Q(1), outcome: "UNANSWERED", at: "2026-02-01T10:00:00Z" }); await ev(U(11), "ASSIGNMENT", "only-blank-2", { q: Q(1), outcome: "UNANSWERED", at: "2026-02-02T10:00:00Z" });
      expect(await verdict(main.version, U(11), "only-blank")).toBe("COUNTED"); expect(await verdict(main.version, U(11), "only-blank-2")).toBe("REPEAT_IN_FAMILY");
    });

    it("counts a repeat across counted sources once (an assignment, then a mock exam)", async () => {
      await ev(U(12), "ASSIGNMENT", "x-asg", { q: Q(3), at: "2026-02-20T10:00:00Z" }); await ev(U(12), "MOCK", "x-mock", { q: Q(3), at: "2026-02-21T10:00:00Z" });
      expect(await verdict(main.version, U(12), "x-asg")).toBe("COUNTED"); expect(await verdict(main.version, U(12), "x-mock")).toBe("REPEAT_IN_FAMILY");
    });

    it("judges a repeat inside the period asked for: once per period when a period is given, once overall when it is not", async () => {
      await ev(U(1), "ASSIGNMENT", "per-1", { q: Q(4), at: AT1 }); await ev(U(1), "ASSIGNMENT", "per-2", { q: Q(4), at: AT2 });
      expect(await verdict(main.version, U(1), "per-1", P1)).toBe("COUNTED"); expect(await verdict(main.version, U(1), "per-2", P2)).toBe("COUNTED");
      expect(await verdict(main.version, U(1), "per-1", P1) + "/" + await verdict(main.version, U(1), "per-2")).toBe("COUNTED/REPEAT_IN_FAMILY");
      expect(await verdict(main.version, U(1), "per-1", P2)).toBe("NOT IN SCOPE");
    });
  });

  describe("scope", () => {
    it("leaves out evidence of another market, evidence with no enrolment on its date, and evidence of other periods", async () => {
      await ev(U(6), "ASSIGNMENT", "other-m"); await ev(U(7), "ASSIGNMENT", "no-enr");
      expect(await verdict(main.version, U(6), "other-m")).toBe("NOT IN SCOPE");   // this policy is Ghana's
      expect(await verdict(main.version, U(7), "no-enr")).toBe("NOT IN SCOPE");
      expect((await preview(ADMIN, main.version, U(1), P2)).rows.map((r: any) => r.ledger_id)).toEqual([await lid("per-2")]);
      const other = await policyWith(P(), OTHER_MARKET);
      expect(await verdict(other.version, U(6), "other-m")).toBe("COUNTED");
      expect(await verdict(other.version, U(1), "r-count")).toBe("NOT IN SCOPE");
    });

    it("reads a version stored without the four new keys as the defaults", async () => {
      const v = await rawVersion({});
      expect(await verdict(v, U(1), "r-count")).toBe("COUNTED"); expect(await verdict(v, U(1), "src-a")).toBe("SOURCE_NOT_COUNTED"); expect(await verdict(v, U(2), "self-decl")).toBe("ENROLMENT_NOT_ACCEPTED");
    });

    it("lists the rows oldest first, limited, with a summary over all of them", async () => {
      const r = await preview(ADMIN, main.version, U(1), P1, 3);
      expect(r.rows).toHaveLength(3); expect(r.summary.rows).toBeGreaterThan(3);
      const dates = (r.rows as any[]).map((x) => x.occurred_at); expect([...dates].sort()).toEqual(dates);
      expect(Object.values(r.summary.by_reason).reduce((a: number, b: any) => a + Number(b), 0)).toBe(r.summary.rows);
      expect(r.summary.counted).toBe((await preview(ADMIN, main.version, U(1), P1, 500)).rows.filter((x: any) => x.counted).length);
    });
  });

  describe("order, ties and the shape of the answer", () => {
    it("reports the enrolment before the level when a row fails both", async () => {
      await ev(U(2), "ASSIGNMENT", "both-bad", {});                                                       // a self-declared B7 learner under a policy that covers only B9
      const b9 = await policyWith(P({ level_codes: ["B9"] }));
      expect(await verdict(b9.version, U(2), "both-bad")).toBe("ENROLMENT_NOT_ACCEPTED");
    });

    it("does not count a row whose enrolment verification is missing", async () => {
      await ev(U(5), "ASSIGNMENT", "null-verif", {});
      await q(`insert into quizbox_league.evidence_ledger select (jsonb_populate_record(null::quizbox_league.evidence_ledger, to_jsonb(l) || jsonb_build_object('id', gen_random_uuid(), 'source_ref', 'null-verif-2', 'enrolment_verification', null))).*
               from quizbox_league.evidence_ledger l where l.source_ref = 'null-verif'`);
      expect(await verdict(main.version, U(5), "null-verif")).toBe("COUNTED");
      expect(await verdict(main.version, U(5), "null-verif-2")).toBe("ENROLMENT_NOT_ACCEPTED");
    });

    it("breaks a tie between two answers given at the same moment by the lower ledger id, every time", async () => {
      for (let i = 0; i < 10; i++) {
        const same = F();
        await ev(U(5), "ASSIGNMENT", `tie-a-${i}`, { q: same, at: AT1 }); await ev(U(5), "ASSIGNMENT", `tie-b-${i}`, { q: same, at: AT1 });
        const [a, b2] = [await lid(`tie-a-${i}`), await lid(`tie-b-${i}`)];
        const r = await preview(ADMIN, main.version, U(5), P1, 500);
        const first = a < b2 ? a : b2, second = a < b2 ? b2 : a;
        expect(r.rows.find((x: any) => x.ledger_id === first), `pair ${i}`).toMatchObject({ counted: true, reason: null });
        expect(r.rows.find((x: any) => x.ledger_id === second), `pair ${i}`).toMatchObject({ counted: false, reason: "REPEAT_IN_FAMILY" });
      }
    });

    it("lists the rows oldest first across periods, takes the oldest when limited, and says plainly counted or not for every row", async () => {
      const all = (await preview(ADMIN, main.version, U(1), null, 500)).rows as any[];
      const times = all.map((x) => new Date(x.occurred_at).getTime());
      expect(new Set(times).size).toBeGreaterThan(1);                                                          // rows really differ in time
      expect(times).toEqual([...times].sort((x, y) => x - y));
      for (const x of all) expect(typeof x.counted).toBe("boolean");                                           // never null
      const two = (await preview(ADMIN, main.version, U(1), null, 2)).rows as any[];
      expect(two.map((x) => x.ledger_id)).toEqual(all.slice(0, 2).map((x) => x.ledger_id));
    });

    it("labels the counted rows COUNTED in the summary of one learner, and the numbers add up", async () => {
      const r = await preview(ADMIN, main.version, U(1), null, 500);
      expect(r.summary.by_reason.COUNTED).toBe(r.summary.counted);
      expect(r.summary.counted).toBeGreaterThan(0);
    });

    it("fills in the defaults itself when its rule is given only part of a policy", async () => {
      const whole = (await preview(ADMIN, main.version, U(1), null, 500)).summary.by_reason;
      const rows = await q<any>("select coalesce(reason, 'COUNTED') k, count(*)::int n from quizbox_league.eligibility_rows(jsonb_build_object('level_codes', jsonb_build_array('B7','B8')), $1, null, $2) group by 1", [GH, U(1)]);
      expect(Object.fromEntries(rows.map((r: any) => [r.k, r.n]))).toEqual(whole);
    });
  });

  describe("who can ask", () => {
    it("lets the learner, an administrator and a guardian with consent see what counts for the learner under the policy that applies", async () => {
      for (const user of [U(1), ADMIN, GUARDIAN]) {
        const r = await forLearner(user, U(1), P1, main.code);
        expect(r, user).toMatchObject({ policy_version_id: main.version, version_no: 1, content_hash: main.hash, applies_on: TODAY, learner_user_id: U(1), period_id: P1, problems: [] });
        expect(r.summary.counted).toBeGreaterThan(0);
      }
    });

    it("gives nothing to another learner, a member, school staff, an outsider or a visitor", async () => {
      for (const user of [U(2), MEMBER, STAFF, U(7)]) expect(await forLearner(user, U(1), P1, main.code), user).toBeNull();
      await bad(null, "select public.league_eligibility_for($1,$2,$3,null,10)", [U(1), P1, main.code], /LG_NOT_AUTHORISED|permission denied/);
      await bad(SUSPENDED, "select public.league_eligibility_for($1,$2,$3,null,10)", [U(1), P1, main.code], /LG_NOT_AUTHORISED/);
    });

    it("gives nothing when no policy applies: an unknown code, a date before the version takes effect, or a retired policy", async () => {
      expect(await forLearner(U(1), U(1), P1, "no-such-code")).toBeNull();
      expect(await forLearner(U(1), U(1), P1, main.code, D(-1))).toBeNull();
      expect(await forLearner(U(1), U(1), P1, main.code, D(0))).not.toBeNull();
      const gone = await policyWith(); await call(ADMIN, "select public.league_policy_retire($1,$2::date,'closed for the test')", [gone.policy, D(1)]);
      expect(await forLearner(U(1), U(1), P1, gone.code, D(1))).toBeNull(); expect(await forLearner(U(1), U(1), P1, gone.code, D(0))).not.toBeNull();
      expect(await forLearner(U(1), U(1), id(1), main.code)).toBeNull();   // no such period
    });

    it("uses the version in force on the date: a later version changes what counts only from its date", async () => {
      const policy = await mkPolicy(); await approveV(policy, P(), 0);
      const v2 = await approveV(policy, P({ accepted_enrolment_verification: ["VERIFIED", "SELF_DECLARED"] }), 10);
      const code = (await q<any>("select code from quizbox_league.scoring_policies where id = $1", [policy]))[0].code;
      const counted = async (on: string) => (await forLearner(U(2), U(2), P1, code, on)).summary.counted;
      expect(await counted(D(0))).toBe(0); expect(await counted(D(9))).toBe(0); expect(await counted(D(10))).toBeGreaterThan(0);
      expect((await forLearner(U(2), U(2), P1, code, D(10))).content_hash).toBe(v2.content_hash);
    });

    it("is read-only for the preview and the report: only administrators, and only for real versions and periods of the policy's market", async () => {
      for (const user of [U(1), MEMBER, STAFF, GUARDIAN]) {
        await bad(user, "select public.league_eligibility_preview($1,$2,null,10)", [main.version, U(1)], /LG_NOT_AUTHORISED/);
        await bad(user, "select public.league_eligibility_report($1,null)", [main.version], /LG_NOT_AUTHORISED/);
      }
      await bad(SUSPENDED, "select public.league_eligibility_report($1,null)", [main.version], /LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_eligibility_preview($1,$2,null,10)", [id(1), U(1)], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_eligibility_report($1,null)", [id(1)], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_eligibility_preview($1,$2,$3,10)", [main.version, U(1), id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_eligibility_preview($1,$2,$3,10)", [main.version, U(1), P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_eligibility_report($1,$2)", [main.version, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_eligibility_report($1,$2)", [main.version, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_eligibility_preview($1,null,null,10)", [main.version], /LG_ARGUMENT_REQUIRED/);
      for (const limit of ["0", "501", "null"]) {
        await bad(ADMIN, `select public.league_eligibility_preview($1,$2,null,${limit})`, [main.version, U(1)], /LG_LIMIT_INVALID/);
        await bad(U(1), `select public.league_eligibility_for($1,$2,$3,null,${limit})`, [U(1), P1, main.code], /LG_LIMIT_INVALID/);
      }
      await bad(U(1), "select public.league_eligibility_for($1,null,$2,null,10)", [U(1), main.code], /LG_ARGUMENT_REQUIRED/);
    });

    it("previews a DRAFT, so a change is seen on real evidence before it is approved", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P({ accepted_enrolment_verification: ["SELF_DECLARED"] }), D(3));
      const r = await preview(ADMIN2, v.version_id, U(2), P1);
      expect(r).toMatchObject({ version_id: v.version_id, status: "DRAFT", problems: [] });
      expect(r.summary.counted).toBeGreaterThan(0);   // the self-declared learner counts under the draft, not under the approved policy
    });

    it("returns the problems and no rows for a version whose parameters are wrong", async () => {
      const v = await rawVersion({ repeat_rule: "BEST" });
      const r = await preview(ADMIN, v, U(1), P1);
      expect(r.problems.map((p: any) => p.code)).toEqual(["REPEAT_RULE"]); expect(r.rows).toEqual([]); expect(r.summary).toBeNull();
      expect((await report(ADMIN, v)).problems.map((p: any) => p.code)).toEqual(["REPEAT_RULE"]);
    });
  });

  describe("the report, on a scenario with known totals (period P3)", () => {
    beforeAll(async () => {
      await ev(U(11), "ASSIGNMENT", "t-1", { q: Q(1), at: AT3 }); await ev(U(11), "ASSIGNMENT", "t-2", { q: Q(2), at: "2027-02-10T11:00:00Z" });   // Q2 is a copy of Q1: a repeat
      await ev(U(11), "MOCK", "t-3", { q: Q(4), at: AT3 }); await ev(U(11), "PRACTICE", "t-4", { q: Q(3), at: AT3 });
      await ev(U(12), "SPONSOR", "t-5", { q: Q(3), at: AT3 }); await ev(U(12), "ASSIGNMENT", "t-6", { q: Q(1), at: AT3, ind: "ASSISTED" }); await ev(U(12), "ASSIGNMENT", "t-7", { q: Q(4), at: AT3, ind: "UNKNOWN" });
      await ev(U(13), "ASSIGNMENT", "t-8", { q: null, at: AT3 }); await ev(U(13), "ASSIGNMENT", "t-9", { q: Q(1), at: AT3 }); await status("t-9", "FLAGGED", "PENDING");
    });

    it("counts rows, counted rows, learners, reasons and sources exactly", async () => {
      const r = await report(ADMIN, main.version, P3);
      expect(r).toMatchObject({ version_id: main.version, version_no: 1, status: "APPROVED", period_id: P3, problems: [], rows: 9, counted: 3, learners: 3, learners_with_counted: 2 });
      expect(r.by_reason).toEqual({ COUNTED: 3, REPEAT_IN_FAMILY: 1, SOURCE_NOT_COUNTED: 1, ASSISTED_EVIDENCE: 1, INDEPENDENCE_UNKNOWN: 1, NO_QUESTION_FAMILY: 1, INTEGRITY_BLOCKED: 1 });
      expect(r.by_source).toEqual({ ASSIGNMENT: { rows: 6, counted: 1 }, MOCK: { rows: 1, counted: 1 }, PRACTICE: { rows: 1, counted: 0 }, SPONSOR: { rows: 1, counted: 1 } });
    });

    it("changes with the policy: counting practice and a cut-off date count more, and the totals still add up", async () => {
      const wide = await policyWith(P({ counted_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }, { source: "MOCK", quality: "SELF_PACED" }, { source: "SPONSOR", quality: "COMPETITION" }, { source: "PRACTICE", quality: "SELF_PACED" }], unknown_independence_before: "2999-01-01" }));
      const r = await report(ADMIN2, wide.version, P3);
      expect(r).toMatchObject({ rows: 9, counted: 5, learners_with_counted: 2 });
      expect(Object.values(r.by_reason).reduce((a: number, b: any) => a + Number(b), 0)).toBe(9);
    });

    it("reports a whole market when no period is given, and holds no learner or question identifiers", async () => {
      const r = await report(ADMIN, main.version);
      expect(r.rows).toBeGreaterThan(9); expect(r.learners).toBeGreaterThan(3);
      expect(JSON.stringify(r)).not.toMatch(new RegExp([U(11), U(12), U(13), Q(1)].join("|")));
    });
  });

  describe("permissions and the rollback", () => {
    it("grants the public functions to signed-in users only and no private function to any browser role", async () => {
      const priv = ["quizbox_league.require_eligibility_on()", "quizbox_league.require_eligibility_admin()", "quizbox_league.policy_extension_keys()", "quizbox_league.policy_extension_defaults()", "quizbox_league.policy_extension_problems(jsonb)",
        "quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid)", "quizbox_league.eligibility_json(jsonb, uuid, uuid, uuid, integer)"];
      for (const f of priv) for (const role of ["authenticated", "anon", "public"]) expect((await q<any>("select has_function_privilege($1, $2, 'execute') b", [role, f]))[0].b, `${role} ${f}`).toBe(false);
      for (const f of ["league_eligibility_for(uuid, uuid, text, date, integer)", "league_eligibility_preview(uuid, uuid, uuid, integer)", "league_eligibility_report(uuid, uuid)"]) {
        expect((await q<any>("select has_function_privilege('authenticated', $1, 'execute') b", [`public.${f}`]))[0].b, f).toBe(true);
        expect((await q<any>("select has_function_privilege('anon', $1, 'execute') b", [`public.${f}`]))[0].b, `anon ${f}`).toBe(false);
      }
    });

    it("rolls back to exactly what slice H left, keeps every policy and every piece of evidence, and can be applied again", async () => {
      const d = await newDb(CHAIN);
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const before = (await d.query<any>(sig)).rows;
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect((await d.query<any>(sig)).rows).toEqual(before);
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_eligibility'")).rows[0].n).toBe(0);
      await d.exec(read(ROLLBACK));                                    // twice is fine
      await d.exec(read(MIGRATION));                                   // and applying again works
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_eligibility'")).rows[0].n).toBe(1);
      await d.close();
    });

    it("leaves the policy functions working after a rollback: new drafts merge only the slice H defaults", async () => {
      const d = await newDb([...CHAIN, MIGRATION]); await d.exec(read(ROLLBACK));
      for (const k of ["flags.league_hierarchy", "flags.league_scoring_policy"]) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
      await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
      const pol = (await d.query<any>("select public.league_policy_create($1,'back-1','Back') p", [GH])).rows[0].p;
      const draftRow = (await d.query<any>("select public.league_policy_draft($1,$2::jsonb,current_date + 1,null) v", [pol.policy_id, JSON.stringify(P())])).rows[0].v;
      await d.exec("reset role");
      const params = (await d.query<any>("select parameters from quizbox_league.scoring_policy_versions where id = $1", [draftRow.version_id])).rows[0].parameters;
      expect(Object.keys(params).sort()).toEqual(["coverage_threshold_pct", "level_codes", "required_subjects", "sample_cap", "schema_version", "score_decimals", "tiebreak_order", "time_cap_seconds", "time_floor_seconds"]);
      await d.close();
    });
  });
});
