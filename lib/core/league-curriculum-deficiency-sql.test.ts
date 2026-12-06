import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 04 (slice P): deficiency detection and recommendations for administrators, counts first. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I),
// the subject mastery (J), the drill-down (N), the sufficiency (O) and this migration are applied unchanged on isolated PostgreSQL. public.* tables are STAND-INS with only the columns the migrations read: the real curriculum tree,
// the real question bank and real evidence are NOT exercised. Evidence is written through the ledger's own internal writer, exactly as the adapters do. Nothing here has been run on Preview or Production.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const LIVE_CHALLENGE = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const LIVE_ATTEMPTS = "supabase/migrations/20261204170000_league_ledger_live_attempts.sql";
const FAMILIES = "supabase/migrations/20261204180000_league_question_families.sql";
const REVISIONS = "supabase/migrations/20261204190000_league_response_revisions.sql";
const UNANSWERED = "supabase/migrations/20261204200000_league_ledger_unanswered.sql";
const TTF = "supabase/migrations/20261204220000_league_question_ttf.sql";
const POLICY = "supabase/migrations/20261204230000_league_scoring_policy.sql";
const ELIGIBILITY = "supabase/migrations/20261205010000_league_scoring_eligibility.sql";
const MASTERY = "supabase/migrations/20261205020000_league_subject_mastery.sql";
const DRILLDOWN = "supabase/migrations/20261205060000_league_curriculum_drilldown.sql";
const SUFFICIENCY = "supabase/migrations/20261205070000_league_curriculum_sufficiency.sql";
const MIGRATION = "supabase/migrations/20261205080000_league_curriculum_deficiency.sql";
const ROLLBACK = "supabase/rollback/league_curriculum_deficiency.sql";
const UPTO_DRILL = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY, DRILLDOWN];
const CHAIN = [...UPTO_DRILL, SUFFICIENCY];

const GH = id(1001), OTHER_MARKET = id(1002);
const ADMIN = id(1), ADMIN2 = id(2), SUSPENDED = id(4), STAFF = id(11), MEMBER = id(13);
const SCHOOL_A = id(201);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(20000 + n);
const AT1 = "2026-02-10T10:00:00Z";

// The curriculum. Mathematics: Strand A > Sub-strand A1 > topics Number (with the indicators Counting and Ordering) and Algebra; Strand B > topics Geometry and Data (no sub-strand).
// English: three topics. Science has the topic Matter and, inside it, the subject Biology with the topic Cells. Art is a subject the policy does not require.
const MATH = id(9300), ENG = id(9400), SCI = id(9500), BIO = id(9510), ART = id(9700);
const STA = id(9331), SSA = id(9332), STB = id(9333);
const M1 = id(9311), M2 = id(9312), M3 = id(9313), M4 = id(9314), I1 = id(9321), I2 = id(9322);
const E1 = id(9411), E2 = id(9412), E3 = id(9413);
const S1 = id(9501), B1 = id(9511), ART1 = id(9701);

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
  insert into public.markets values ('${GH}','Ghana'),('${OTHER_MARKET}','Elsewhere');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${ADMIN2}','admin','active'),('${SUSPENDED}','admin','suspended'),('${STAFF}','user','active'),('${MEMBER}','user','active');
  insert into public.user_market_memberships values ('${MEMBER}','${GH}',true);
`;

const sources = `
  create type public.attempt_status as enum ('in_progress','submitted','expired');
  create table public.questions(id uuid primary key, curriculum_node_id uuid, duplicate_group_id text, status text default 'active', validation_status text default 'approved');
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create table public.assessments(id uuid primary key, reference_type text, competition_snapshot_id uuid);
  create table public.assessment_questions(id uuid primary key default gen_random_uuid(), assessment_id uuid, question_id uuid, marks_snapshot numeric default 1, question_version_snapshot integer);
  create table public.assignments(id uuid primary key, assessment_id uuid, mode text default 'ASSESSMENT');
  create table public.assignment_question_versions(id uuid primary key default gen_random_uuid(), assignment_id uuid, question_id uuid, question_version integer, marks numeric default 1);
  create table public.attempts(id uuid primary key, assessment_id uuid, assignment_id uuid, allocation_id uuid, scheduled_assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', submitted_at timestamptz, score numeric, started_at timestamptz default now());
  create table public.curriculum_nodes(id uuid primary key, parent_id uuid, node_type text, title text);
  create table public.responses(id uuid primary key, attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, selected_value jsonb, is_correct boolean, marks_awarded numeric default 0,
    response_seconds integer default 0, answered_at timestamptz default now(), unique (attempt_id, question_id));
  create table public.challenge_questions(id uuid primary key, source_question_id uuid);
  create table public.challenge_attempts(id uuid primary key, user_id uuid, submitted_at timestamptz, score integer, expired boolean default false);
  create table public.challenge_responses(attempt_id uuid, question_id uuid, chosen_index smallint, is_correct boolean not null);
  create function public.qb_submit_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
  begin return jsonb_build_object('ok', true); end $f$;
  create function public.qb_complete_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
  begin return public.qb_submit_attempt(p_attempt); end $f$;
  grant execute on function public.qb_complete_attempt(uuid) to authenticated;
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
const NEW_FLAG = "flags.league_curriculum_deficiency";
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_curriculum_drilldown", "flags.league_curriculum_sufficiency", NEW_FLAG];
const newDb = async (upTo: string[]) => {
  const d = new PGlite();
  await d.exec(base); await d.exec(sources);
  for (const f of upTo) await d.exec(read(f));
  return d;
};
const fnHashes = async (d: PGlite) => (await d.query<any>(`select p.oid::regprocedure::text sig, md5(p.prosrc) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('quizbox_league','quizbox_core','public') order by 1`)).rows as { sig: string; h: string }[];

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const P = (over: Record<string, unknown> = {}) => ({ sample_cap: 8, level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 60 }, { subject_node_id: ENG, weight: 40 }], ...over });

let seq = 0;
const mkPolicy = async () => { seq += 1; return (await call<any>(ADMIN, "select public.league_policy_create($1,$2,$3)", [GH, `pol-${seq}`, `Policy ${seq}`])).policy_id as string; };
const approveV = async (policy: string, params: unknown, day: number) => {
  const v = await call<any>(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify(params), D(day)]);
  return call<any>(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]);
};
const policyWith = async (params: unknown = P()) => (await approveV(await mkPolicy(), params, 0)).version_id as string;
const draftOnly = async (params: unknown = P()) => (await call<any>(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [await mkPolicy(), JSON.stringify(params), D(1)])).version_id as string;

// ---------------------------------------------------------------------------------------------------------------------------------- evidence
let nq = 0;
const newQ = async (node: string | null = null) => { nq += 1; await q("insert into public.questions(id, curriculum_node_id) values ($1,$2)", [Q(nq), node]); return Q(nq); };
let nref = 0;
const ev = async (learner: string, node: string | null, outcome = "CORRECT", o: { qid?: string; ind?: string; at?: string } = {}) => {
  nref += 1; const qid = o.qid ?? await newQ();
  await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,$8,'CONTROLLED')",
    [learner, `r${nref}`, o.at ?? new Date(new Date(AT1).getTime() + nref * 60_000).toISOString(), outcome, outcome === "CORRECT" ? 1 : 0, qid, node, o.ind ?? "INDEPENDENT"]);
  return qid;
};
const D1 = "2026-02-10T10:00:00Z", D2 = "2026-02-11T10:00:00Z";
// Answers on two UTC days so the default two-day rule is met: the first answer on day one, the rest on day two. C correct, W wrong.
const two = async (learner: string, node: string | null, pattern: string, o: { ind?: string } = {}) => {
  let n = 0; for (const c of pattern) { await ev(learner, node, c === "C" ? "CORRECT" : "INCORRECT", { ...o, at: new Date(new Date(n === 0 ? D1 : D2).getTime() + n * 60_000).toISOString() }); n += 1; }
};

let P1 = "", P_OTHER = "", VER = "", DRAFT = "";
let learner = 0;
const L = () => { learner += 1; if (learner > 60) throw new Error("out of learners"); return U(learner); };
const df = (user: string | null, version: string, who: string, period: string, type: string | null = "topic", on: string | null = null, limit: number | null = 100) =>
  call<any>(user, "select public.league_curriculum_deficiencies($1,$2,$3,$4,$5::date,$6)", [version, who, period, type, on, limit]);
const dc = (user: string | null, version: string, period: string, type: string | null = "topic", on: string | null = null, limit: number | null = null) =>
  call<any>(user, "select public.league_curriculum_deficiency_counts($1,$2,$3,$4::date,$5)", [version, period, type, on, limit]);
const setTh = (market: string, params: unknown, from: string) => call<any>(ADMIN, "select public.league_curriculum_thresholds_set($1,$2::jsonb,$3::date,$4)", [market, JSON.stringify(params), from, "Owner decision for the pilot"]);
const DEFAULTS = { schema_version: 1, min_distinct_questions: 3, min_distinct_days: 2, verified_accuracy_pct: 80, deficiency_accuracy_pct: 50, independent_share_pct: 0 };
const titles = (list: any[]) => list.map((x) => x.title).sort();
const snapshot = async () => ({ audit: await count("public.audit_logs"), ledger: await count("quizbox_league.evidence_ledger"), settings: await count("public.platform_settings"), links: await count("quizbox_league.question_indicator_links"),
  thresholds: await count("quizbox_league.curriculum_thresholds"), questions: await count("public.questions"), enrol: await count("quizbox_league.learner_enrolments") });

let before: { sig: string; h: string }[] = [];
let A = "", B = "", C = "";
beforeAll(async () => {
  db = await newDb(CHAIN);
  before = await fnHashes(db);
  await db.exec(read(MIGRATION));
  const per = async (market: string, year: string, from: string, to: string) =>
    (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,$2,1,$3,$4) returning id", [market, year, from, to]))[0].id as string;
  P1 = await per(GH, "2025/2026", "2026-01-05", "2026-04-10"); P_OTHER = await per(OTHER_MARKET, "2025/2026", "2026-01-05", "2026-04-10");
  for (let n = 1; n <= 60; n++) {
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7','2025-09-01','VERIFIED','ADMIN')", [U(n), GH, SCHOOL_A]);
  }
  await q(`insert into public.curriculum_nodes values ('${MATH}',null,'subject','Mathematics'),('${ENG}',null,'subject','English'),('${SCI}',null,'subject','Science'),('${BIO}','${SCI}','subject','Biology'),('${ART}',null,'subject','Art'),
    ('${STA}','${MATH}','strand','Strand A'),('${SSA}','${STA}','sub_strand','Sub-strand A1'),('${STB}','${MATH}','strand','Strand B'),
    ('${M1}','${SSA}','topic','Number'),('${M2}','${SSA}','topic','Algebra'),('${M3}','${STB}','topic','Geometry'),('${M4}','${STB}','topic','Data'),
    ('${I1}','${M1}','learning_indicator','Counting'),('${I2}','${M1}','learning_indicator','Ordering'),
    ('${E1}','${ENG}','topic','Reading'),('${E2}','${ENG}','topic','Grammar'),('${E3}','${ENG}','topic','Writing'),
    ('${S1}','${SCI}','topic','Matter'),('${B1}','${BIO}','topic','Cells'),('${ART1}','${ART}','topic','Drawing')`);
  // The bank: three questions on each required topic (Q(1), Q(2), Q(3) on Number), none on the indicators.
  for (const n of [M1, M2, M3, M4, E1, E2, E3]) { await newQ(n); await newQ(n); await newQ(n); }
  for (const f of FLAGS) await flag(f, true);
  TODAY = (await q<any>("select ((now() at time zone 'UTC')::date)::text d"))[0].d;
  VER = await policyWith();
  DRAFT = await draftOnly();
  // Learner A: Number is a deficiency (25 per cent over four answers on two days, one on a bank question); Algebra is verified; Geometry sits exactly at 50 per cent; Data has one wrong answer; English has none.
  A = L(); B = L(); C = L();
  await two(A, M1, "WWW"); await ev(A, M1, "CORRECT", { qid: Q(1), at: D2 });
  await two(A, M2, "CCC"); await two(A, M3, "CWCW"); await ev(A, M4, "INCORRECT");
  // Learner B: Reading is a deficiency (0 per cent over three answers).
  await two(B, E1, "WWW");
  // Learner C: only indicator-level evidence, on Counting.
  await two(C, I1, "WWW");
}, 180_000);
afterAll(async () => { await db.close(); });

describe("slice P: deficiency detection and recommendations (counts first, administrators only)", () => {
  describe("installed OFF, nothing else changed", () => {
    it("refuses to install without the sufficiency of slice O", async () => {
      const d = await newDb(UPTO_DRILL);
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/);
      await d.close();
    });
    it("seeds one flag, false, and adds no table", async () => {
      const d = await newDb(CHAIN);
      const tables = async () => (await d.query<any>("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'quizbox_league' and c.relkind = 'r'")).rows[0].n;
      const t0 = await tables(); await d.exec(read(MIGRATION));
      expect(await tables()).toBe(t0);
      expect((await d.query<any>("select key, value from public.platform_settings where key like 'flags.league_curriculum_def%'")).rows).toEqual([{ key: NEW_FLAG, value: false }]);
      await d.close();
    });
    it("changes no function that existed before (each body is byte for byte the same)", async () => {
      const after = new Map((await fnHashes(db)).map((x) => [x.sig, x.h]));
      expect(before.length).toBeGreaterThan(100);
      for (const b of before) expect(after.get(b.sig), b.sig).toBe(b.h);
    });
    it("adds exactly two public functions", async () => {
      const added = (await fnHashes(db)).map((x) => x.sig).filter((s) => !before.some((b) => b.sig === s) && s.startsWith("league_"));
      expect(added.sort()).toEqual(["league_curriculum_deficiencies(uuid,uuid,uuid,text,date,integer)", "league_curriculum_deficiency_counts(uuid,uuid,text,date,integer)"]);
    });
    it("nothing writes: every function is STABLE or IMMUTABLE and pins its search_path", async () => {
      const names = ["require_deficiency_admin", "curriculum_node_types", "curriculum_findings", "curriculum_bank", "curriculum_recommendation", "league_curriculum_deficiencies", "league_curriculum_deficiency_counts"];
      const rows = await q<any>("select proname, provolatile, proconfig from pg_proc where proname = any($1::text[])", [names]);
      expect(rows.length).toBe(7);
      for (const r of rows) { expect(String(r.proconfig), r.proname).toContain("search_path="); expect(r.provolatile === "s" || r.provolatile === "i", r.proname).toBe(true); }
    });
    it("grants: the two calls go to authenticated only; the helpers go to nobody", async () => {
      const acl = await q<{ schema: string; name: string; anon: boolean; authenticated: boolean }>(
        "select n.nspname as schema, p.proname as name, has_function_privilege('anon',p.oid,'EXECUTE') as anon, has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname = any($1::text[])",
        [["require_deficiency_admin", "curriculum_node_types", "curriculum_findings", "curriculum_bank", "curriculum_recommendation", "league_curriculum_deficiencies", "league_curriculum_deficiency_counts"]],
      );
      expect(acl).toHaveLength(7);
      for (const fn of acl) {
        expect(fn.anon, fn.name).toBe(false);
        expect(fn.authenticated, fn.name).toBe(fn.schema === "public");
      }
      await bad(null, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, P1], /permission denied/);
      await bad(null, "select public.league_curriculum_deficiencies($1,$2,$3)", [VER, A, P1], /permission denied/);
      await bad(ADMIN, "select quizbox_league.require_deficiency_admin()", [], /permission denied/);
      await bad(ADMIN, "select quizbox_league.curriculum_node_types()", [], /permission denied/);
      await bad(ADMIN, "select quizbox_league.curriculum_recommendation($1,'x',1,1)", [M1], /permission denied/);
      await bad(ADMIN, "select * from quizbox_league.curriculum_bank('{}'::jsonb,'topic',null)", [], /permission denied/);
    });
    it("the rollback removes everything it added and nothing else, and the migration can be applied again", async () => {
      const d = await newDb(CHAIN); const b = await fnHashes(d);
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect(await fnHashes(d)).toEqual(b);
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(0);
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(1);
      await d.close();
    });
  });

  describe("access and arguments", () => {
    it("every flag it needs gates both calls, and so do the roles", async () => {
      for (const f of FLAGS) {
        await flag(f, false);
        await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3)", [VER, A, P1], /QB_FEATURE_DISABLED/);
        await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, P1], /QB_FEATURE_DISABLED/);
        await flag(f, true);
      }
      for (const who of [STAFF, MEMBER, SUSPENDED, A]) {
        await bad(who, "select public.league_curriculum_deficiencies($1,$2,$3)", [VER, A, P1], /LG_NOT_AUTHORISED/);
        await bad(who, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, P1], /LG_NOT_AUTHORISED/);
      }
    });
    it("checks its arguments", async () => {
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,null,$2)", [VER, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,null)", [VER, A], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,null)", [VER, A, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,'bogus')", [VER, A, P1], /LG_NODE_TYPE_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,'topic',null,0)", [VER, A, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,'topic',null,501)", [VER, A, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,'topic',null,null)", [VER, A, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3)", [id(1), A, P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3)", [VER, A, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3)", [VER, A, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,null)", [VER], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2,null)", [VER, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2,'bogus')", [VER, P1], /LG_NODE_TYPE_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2,'topic',null,0)", [VER, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2)", [id(1), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, P_OTHER], /LG_PERIOD_MARKET/);
    });
    it("works on a draft version, and returns the shape problems of a bad one instead of failing", async () => {
      expect((await df(ADMIN, DRAFT, A, P1)).summary.nodes).toBe(7);
      expect((await dc(ADMIN, DRAFT, P1)).nodes_total).toBe(7);
      const policy = await mkPolicy();
      const raw = (await q<any>("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,1,$2::jsonb,$3::date,$4::uuid,array[$4::uuid]) returning id",
        [policy, JSON.stringify({ schema_version: 1, sample_cap: 0, level_codes: ["B7"], required_subjects: [] }), D(1), ADMIN]))[0].id as string;
      const r = await df(ADMIN, raw, A, P1);
      expect(r.problems.length).toBeGreaterThan(0); expect(r.deficiencies).toBeUndefined();
      const c = await dc(ADMIN, raw, P1);
      expect(c.problems.length).toBeGreaterThan(0); expect(c.nodes).toBeUndefined();
    });
  });

  describe("what is a deficiency, what is a gap", () => {
    it("a deficiency needs enough evidence and accuracy below the line; everything short of that is a gap or fine", async () => {
      const r = await df(ADMIN, VER, A, P1);
      expect(r).toMatchObject({ version_id: VER, period_id: P1, learner_user_id: A, node_type: "topic", problems: [], thresholds: { source: "DEFAULTS" } });
      expect(r.summary).toEqual({ nodes: 7, deficiencies: 1, gaps_in_evidence: 4, ok: 2, recommendable: 1 });
      expect(titles(r.deficiencies)).toEqual(["Number"]);
      expect(r.deficiencies[0].evidence.state).toBe("DEVELOPING");
      // Data (one wrong answer) and the three English topics (no answer) are gaps in evidence, never deficiencies.
      expect(titles(r.gaps)).toEqual(["Data", "Grammar", "Reading", "Writing"]);
      for (const g of r.gaps) { expect(g.evidence.state).toBe("INSUFFICIENT_EVIDENCE"); expect(g.recommendation).toBeNull(); }
      // Algebra is verified and Geometry sits exactly at 50 per cent: neither is listed.
      expect(titles([...r.deficiencies, ...r.gaps])).not.toContain("Algebra");
      expect(titles([...r.deficiencies, ...r.gaps])).not.toContain("Geometry");
    });
    it("a node is judged on its own evidence including everything below it", async () => {
      const r = await df(ADMIN, VER, C, P1);
      expect(r.summary.deficiencies).toBe(1);
      expect(titles(r.deficiencies)).toEqual(["Number"]);
    });
    it("a different level can be asked for: indicators, with the path to each", async () => {
      const r = await df(ADMIN, VER, C, P1, "learning_indicator");
      expect(r.node_type).toBe("learning_indicator");
      expect(r.summary).toEqual({ nodes: 2, deficiencies: 1, gaps_in_evidence: 1, ok: 0, recommendable: 0 });
      expect(titles(r.deficiencies)).toEqual(["Counting"]);
      expect(r.deficiencies[0].path.map((p: any) => p.title)).toEqual(["Mathematics", "Strand A", "Sub-strand A1", "Number", "Counting"]);
      expect(titles(r.gaps)).toEqual(["Ordering"]);
    });
    it("a learner with no evidence has no deficiency at all, only gaps", async () => {
      const r = await df(ADMIN, VER, L(), P1);
      expect(r.summary).toEqual({ nodes: 7, deficiencies: 0, gaps_in_evidence: 7, ok: 0, recommendable: 0 });
    });
    it("the line is the dated threshold of the market: another version decides the same evidence differently", async () => {
      await setTh(GH, { ...DEFAULTS, deficiency_accuracy_pct: 20 }, "2035-01-01");
      expect((await df(ADMIN, VER, A, P1, "topic", "2034-12-31")).summary.deficiencies).toBe(1);
      const later = await df(ADMIN, VER, A, P1, "topic", "2035-01-02");
      expect(later.summary).toMatchObject({ deficiencies: 0, ok: 3 });
      expect(later.thresholds.source).not.toBe("DEFAULTS");
      // Raising the line makes Geometry (50 per cent) a deficiency as well.
      await setTh(GH, { ...DEFAULTS, deficiency_accuracy_pct: 60 }, "2036-01-01");
      expect(titles((await df(ADMIN, VER, A, P1, "topic", "2036-01-02")).deficiencies)).toEqual(["Geometry", "Number"]);
    });
    it("lists are capped by the limit and say so", async () => {
      const r = await df(ADMIN, VER, A, P1, "topic", null, 1);
      expect(r.gaps.length).toBe(1); expect(r.deficiencies.length).toBe(1);
      expect(r.lists_truncated).toEqual({ deficiencies: false, gaps: true });
      expect(r.summary.gaps_in_evidence).toBe(4);
    });
  });

  describe("recommendations are fixed objects built from the bank", () => {
    it("points to the node and counts the bank and the questions this learner has not met", async () => {
      const r = await df(ADMIN, VER, A, P1);
      expect(r.deficiencies[0].recommendation).toEqual({ recommendable: true, action: "PRACTISE_NODE", node_id: M1, node_title: "Number", bank_questions: 3, unseen_questions: 2 });
      expect(r.deficiencies[0].bank_questions).toBe(3);
    });
    it("only active, approved or validated questions count; a node with no question is not recommended", async () => {
      await q("update public.questions set status = 'retired' where id = $1", [Q(2)]);
      await q("update public.questions set validation_status = 'Validated' where id = $1", [Q(3)]);
      expect((await df(ADMIN, VER, A, P1)).deficiencies[0].recommendation).toMatchObject({ recommendable: true, bank_questions: 2, unseen_questions: 1 });
      await q("update public.questions set validation_status = 'draft' where id = $1", [Q(3)]);
      expect((await df(ADMIN, VER, A, P1)).deficiencies[0].recommendation).toMatchObject({ recommendable: true, bank_questions: 1, unseen_questions: 0 });
      await q("update public.questions set validation_status = 'draft' where id = $1", [Q(1)]);
      const r = await df(ADMIN, VER, A, P1);
      expect(r.deficiencies[0].recommendation).toEqual({ recommendable: false, action: null, reason: "NO_QUESTIONS_IN_BANK", node_id: M1, node_title: "Number", bank_questions: 0, unseen_questions: 0 });
      expect(r.summary).toMatchObject({ deficiencies: 1, recommendable: 0 });
      expect((await dc(ADMIN, VER, P1)).deficiencies_without_bank).toBe(2);
      await q("update public.questions set status = 'active' where id = $1", [Q(2)]);
      await q("update public.questions set validation_status = 'approved' where id in ($1,$2)", [Q(1), Q(3)]);
      expect((await df(ADMIN, VER, A, P1)).deficiencies[0].recommendation.bank_questions).toBe(3);
    });
    it("indicators have no question of their own here, so they are not recommended", async () => {
      const r = await df(ADMIN, VER, C, P1, "learning_indicator");
      expect(r.deficiencies[0].recommendation).toMatchObject({ recommendable: false, reason: "NO_QUESTIONS_IN_BANK" });
    });
    it("carries no free text about the learner: only the node, the counts and fixed codes", async () => {
      const rec = (await df(ADMIN, VER, A, P1)).deficiencies[0].recommendation;
      expect(Object.keys(rec).sort()).toEqual(["action", "bank_questions", "node_id", "node_title", "recommendable", "unseen_questions"]);
    });
  });

  describe("the counts view", () => {
    it("names no learner and returns no learner's figure", async () => {
      const c = await dc(ADMIN, VER, P1);
      const text = JSON.stringify(c);
      for (const who of [A, B, C]) expect(text).not.toContain(who);
      expect(text).not.toContain("learner_user_id");
      expect(c).toMatchObject({ version_id: VER, period_id: P1, node_type: "topic", problems: [], writes_nothing: true, sample_limit: null });
    });
    it("agrees with the sum of the per-learner answers, node by node", async () => {
      const ids = (await q<any>("select distinct learner_user_id u from quizbox_league.evidence_ledger where period_id = $1", [P1])).map((r) => r.u as string);
      expect(ids.length).toBeGreaterThanOrEqual(3);
      const per = await Promise.all(ids.map((u) => df(ADMIN, VER, u, P1)));
      const c = await dc(ADMIN, VER, P1);
      expect(c.learners_total).toBe(ids.length); expect(c.learners_looked_at).toBe(ids.length);
      expect(c.deficiencies).toBe(per.reduce((s, r) => s + r.summary.deficiencies, 0));
      expect(c.gaps_in_evidence).toBe(per.reduce((s, r) => s + r.summary.gaps_in_evidence, 0));
      expect(c.learners_with_a_deficiency).toBe(per.filter((r) => r.summary.deficiencies > 0).length);
      expect(c.nodes_total).toBe(7); expect(c.nodes_listed).toBe(7);
      for (const n of c.nodes) {
        expect(n.learners).toBe(ids.length);
        expect(n.with_deficiency, n.title).toBe(per.filter((r) => titles(r.deficiencies).includes(n.title)).length);
        expect(n.with_gap_in_evidence, n.title).toBe(per.filter((r) => titles(r.gaps).includes(n.title)).length);
        expect(n.with_deficiency + n.with_gap_in_evidence + n.ok, n.title).toBe(n.learners);
        expect(n.recommendable).toBe(n.with_deficiency > 0 && n.bank_questions > 0);
      }
      expect(c.nodes_with_a_deficiency).toBe(c.nodes.filter((n: any) => n.with_deficiency > 0).length);
      // Number (A and C) comes first, then Reading (B).
      expect(c.nodes.slice(0, 2).map((n: any) => n.title)).toEqual(["Number", "Reading"]);
      expect(c.nodes[0]).toMatchObject({ node_id: M1, with_deficiency: 2, bank_questions: 3, recommendable: true });
    });
    it("a fixed sample looks at that many learners, the same ones every time", async () => {
      const a = await dc(ADMIN, VER, P1, "topic", null, 1);
      const b = await dc(ADMIN, VER, P1, "topic", null, 1);
      expect(a.learners_looked_at).toBe(1); expect(a.sample_limit).toBe(1); expect(a.learners_total).toBeGreaterThanOrEqual(3);
      expect(a).toEqual(b);
      expect((await dc(ADMIN, VER, P1, "topic", null, 100000)).learners_looked_at).toBe(a.learners_total);
    });
    it("works at the level of indicators too", async () => {
      const c = await dc(ADMIN, VER, P1, "learning_indicator");
      expect(c.nodes_total).toBe(2);
      expect(c.nodes.find((n: any) => n.title === "Counting")).toMatchObject({ with_deficiency: 1, bank_questions: 0, recommendable: false });
    });
  });

  describe("regressions found by mutation testing", () => {
    it("uses distinct days and reports the independent share of the evidence", async () => {
      const who = L();
      for (const at of [D1, "2026-02-10T10:01:00Z", "2026-02-10T10:02:00Z"]) {
        await ev(who, M1, "INCORRECT", { at });
      }
      const first = await df(ADMIN, VER, who, P1);
      expect(first.gaps.find((node: { title: string }) => node.title === "Number")).toBeDefined();
      await ev(who, M1, "INCORRECT", { at: D2, ind: "UNKNOWN" });
      const version = await draftOnly(P({ unknown_independence_before: "2026-03-01" }));
      const second = await df(ADMIN, version, who, P1);
      expect(second.deficiencies[0].evidence.independent_share_pct).toBe(75);
    });

    it("orders both lists and reports truncation only when a row is omitted", async () => {
      const all = await df(ADMIN, VER, A, P1, "topic", "2036-01-02", 4);
      expect(all.deficiencies.map((node: { title: string }) => node.title)).toEqual(["Number", "Geometry"]);
      expect(all.gaps.map((node: { title: string }) => node.title)).toEqual(["Data", "Grammar", "Reading", "Writing"]);
      expect(all.lists_truncated).toEqual({ deficiencies: false, gaps: false });
      const capped = await df(ADMIN, VER, A, P1, "topic", "2036-01-02", 1);
      expect(capped.deficiencies).toEqual(all.deficiencies.slice(0, 1));
      expect(capped.lists_truncated).toEqual({ deficiencies: true, gaps: true });
    });

    it("uses the dated thresholds in counts", async () => {
      const first = await dc(ADMIN, VER, P1, "topic", "2034-12-31");
      const second = await dc(ADMIN, VER, P1, "topic", "2035-01-02");
      expect(second.deficiencies).toBeLessThan(first.deficiencies);
    });

    it("does not use another learner's answers to compute unseen questions", async () => {
      await ev(B, M1, "CORRECT", { qid: Q(2), at: D2 });
      const result = await df(ADMIN, VER, A, P1);
      expect(result.deficiencies[0].recommendation.unseen_questions).toBe(2);
    });
    it("samples the hash-ordered learner and counts unique learners across findings", async () => {
      const hashFirst = U(18);
      await ev(hashFirst, M1, "INCORRECT", { at: D2 });
      const [expected] = await q<{ learner: string }>(
        "select distinct learner_user_id as learner, md5(learner_user_id::text) as digest from quizbox_league.evidence_ledger where period_id = $1 order by digest, learner limit 1",
        [P1],
      );
      expect(expected.learner).toBe(hashFirst);
      const individual = await df(ADMIN, VER, expected.learner, P1);
      const sampled = await dc(ADMIN, VER, P1, "topic", null, 1);
      expect(sampled.deficiencies).toBe(individual.summary.deficiencies);
      for (const node of sampled.nodes) {
        expect(node.with_deficiency, node.title).toBe(Number(titles(individual.deficiencies).includes(node.title)));
        expect(node.with_gap_in_evidence, node.title).toBe(Number(titles(individual.gaps).includes(node.title)));
      }

      const later = await dc(ADMIN, VER, P1, "topic", "2036-01-02");
      expect(later.deficiencies).toBeGreaterThan(later.learners_with_a_deficiency);
      expect(later.learners_with_a_deficiency).toBe(3);
    });

    it("caps the counts list after ordering by deficiencies and gaps", async () => {
      const nodes = Array.from({ length: 200 }, (_, i) => id(20000 + i));
      await q("insert into public.curriculum_nodes select n, $2, 'topic', 'Z extra topic ' || n from unnest($1::uuid[]) n", [nodes, ENG]);
      try {
        const result = await dc(ADMIN, VER, P1);
        expect(result).toMatchObject({ nodes_total: 207, nodes_listed: 200 });
        expect(result.nodes.slice(0, 2).map((node: { title: string }) => node.title)).toEqual(["Number", "Reading"]);
        expect(result.nodes.some((node: { title: string }) => node.title === "Geometry")).toBe(false);
      } finally {
        await q("delete from public.curriculum_nodes where id = any($1::uuid[])", [nodes]);
      }
    });

    it("keeps counts at zero for an empty period and excludes learners from a different period", async () => {
      const row = (await q<{ id: string }>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2026/2027',1,'2026-09-01','2026-12-01') returning id", [GH]))[0];
      const result = await dc(ADMIN, VER, row.id);
      expect(result).toMatchObject({ learners_total: 0, learners_looked_at: 0, nodes_total: 7 });
      expect(result.nodes).toHaveLength(7);
      expect(result.nodes.every((node: { learners: number }) => node.learners === 0)).toBe(true);
      // Exercise the read guard with an imported row whose market and period do not agree.
      const who = L();
      await q(
        "insert into quizbox_league.evidence_ledger(learner_user_id, source, source_ref, occurred_at, outcome, marks_awarded, marks_available, enrolment_id, market_id, level_code, period_id) select $1, 'ASSIGNMENT', 'cross-market-fixture', '2026-10-01', 'INCORRECT', 0, 1, id, $2, level_code, $3 from quizbox_league.learner_enrolments where learner_user_id = $1",
        [who, OTHER_MARKET, row.id],
      );
      expect(await dc(ADMIN, VER, row.id)).toEqual(result);
    });
  });

  describe("it writes nothing", () => {
    it("neither call changes any row, not even an audit row", async () => {
      const s0 = await snapshot();
      await df(ADMIN, VER, A, P1); await df(ADMIN, VER, C, P1, "learning_indicator"); await dc(ADMIN, VER, P1); await dc(ADMIN, VER, P1, "topic", null, 1);
      expect(await snapshot()).toEqual(s0);
    });
    it("a refused call changes nothing either", async () => {
      const s0 = await snapshot();
      await bad(STAFF, "select public.league_curriculum_deficiency_counts($1,$2)", [VER, P1], /LG_NOT_AUTHORISED/);
      expect(await snapshot()).toEqual(s0);
    });
  });
});
