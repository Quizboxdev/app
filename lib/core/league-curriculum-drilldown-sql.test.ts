import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 04 (slice N): the curriculum drill-down reader and the shape report. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I),
// the subject mastery (J) and this migration are applied unchanged on isolated PostgreSQL. public.* tables are STAND-INS with only the columns the migrations read: the real curriculum tree, the real question bank
// and real evidence are NOT exercised. Evidence is written through the ledger's own internal writer, exactly as the adapters do. Nothing here has been run on Preview or Production.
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
const MIGRATION = "supabase/migrations/20261205060000_league_curriculum_drilldown.sql";
const ROLLBACK = "supabase/rollback/league_curriculum_drilldown.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY];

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
const NEW_FLAG = "flags.league_curriculum_drilldown";
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", NEW_FLAG];
const newDb = async (upTo: string[]) => {
  const d = new PGlite();
  await d.exec(base); await d.exec(sources);
  for (const f of upTo) await d.exec(read(f));
  return d;
};
const fnHashes = async (d: PGlite) => (await d.query<any>(`select p.oid::regprocedure::text sig, md5(p.prosrc) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('quizbox_league','quizbox_core','public') order by 1`)).rows as { sig: string; h: string }[];

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// A sample of 8 questions: Mathematics (60) has four topics, so 2 each; English (40) has three, so 3, 3 and 2.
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
// One answer on a node. A new question of its own unless `qid` is given.
const ev = async (learner: string, node: string | null, outcome = "CORRECT", o: { qid?: string; ind?: string; at?: string } = {}) => {
  nref += 1; const qid = o.qid ?? await newQ();
  await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,$8,'CONTROLLED')",
    [learner, `r${nref}`, o.at ?? new Date(new Date(AT1).getTime() + nref * 60_000).toISOString(), outcome, outcome === "CORRECT" ? 1 : 0, qid, node, o.ind ?? "INDEPENDENT"]);
  return qid;
};
// Answers on a node, one per letter: C correct, W wrong
const ans = async (learner: string, node: string | null, pattern: string, o: { ind?: string } = {}) => { for (const c of pattern) await ev(learner, node, c === "C" ? "CORRECT" : "INCORRECT", o); };

let P1 = "", P_OTHER = "", VER = "", DRAFT = "";
let learner = 0;
const L = () => { learner += 1; if (learner > 60) throw new Error("out of learners"); return U(learner); };
const dd = (user: string | null, version: string, who: string, period: string, node: string | null = null, limit = 100) =>
  call<any>(user, "select public.league_curriculum_drilldown($1,$2,$3,$4,$5)", [version, who, period, node, limit]);
const kid = (r: any, title: string) => r.children.find((c: any) => c.title === title);
const titles = (r: any) => r.children.map((c: any) => c.title);
const snapshot = async () => ({ audit: await count("public.audit_logs"), ledger: await count("quizbox_league.evidence_ledger"), settings: await count("public.platform_settings"), links: await count("quizbox_league.question_indicator_links"), ttf: await count("quizbox_league.question_ttf") });

let before: { sig: string; h: string }[] = [];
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
  for (const n of [M1, M2, M3, M4, E1, E2, E3]) { await newQ(n); await newQ(n); await newQ(n); }
  for (const f of FLAGS) await flag(f, true);
  TODAY = (await q<any>("select ((now() at time zone 'UTC')::date)::text d"))[0].d;
  VER = await policyWith();
  DRAFT = await draftOnly();
}, 120_000);
afterAll(async () => { await db.close(); });

describe("slice N: the curriculum drill-down reader", () => {
  describe("installed OFF, nothing else changed", () => {
    it("refuses to install without the subject mastery of slice J", async () => {
      const d = await newDb(CHAIN.slice(0, -1));
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/);
      await d.close();
    });
    it("seeds one flag, false, and the new table is empty", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      const flags = (await d.query<any>("select key, value from public.platform_settings where key like 'flags.league_curriculum%'")).rows;
      expect(flags).toEqual([{ key: NEW_FLAG, value: false }]);
      expect(Number((await d.query<any>("select count(*)::int n from quizbox_league.question_indicator_links")).rows[0].n)).toBe(0);
      await d.close();
    });
    it("changes no function that existed before (each body is byte for byte the same)", async () => {
      const after = new Map((await fnHashes(db)).map((x) => [x.sig, x.h]));
      expect(before.length).toBeGreaterThan(100);
      for (const b of before) expect(after.get(b.sig), b.sig).toBe(b.h);
    });
    it("adds exactly two public functions", async () => {
      const added = (await fnHashes(db)).map((x) => x.sig).filter((s) => !before.some((b) => b.sig === s) && s.startsWith("league_curriculum"));
      expect(added.sort()).toEqual(["league_curriculum_drilldown(uuid,uuid,uuid,uuid,integer)", "league_curriculum_shape(uuid,uuid)"]);
    });
    it("is STABLE: both calls and every helper are read-only", async () => {
      const rows = await q<any>("select proname, provolatile from pg_proc p join pg_namespace n on n.oid = p.pronamespace where proname like 'curriculum\\_%' or proname like 'league\\_curriculum\\_%' or proname = 'require_drilldown_admin'");
      expect(rows.length).toBe(8);
      for (const r of rows) expect(r.provolatile === "s" || r.provolatile === "i", r.proname).toBe(true);
      const cfg = await q<any>("select proname, proconfig from pg_proc where proname like 'curriculum\\_%' or proname like 'league\\_curriculum\\_%' or proname = 'require_drilldown_admin'");
      for (const r of cfg) expect(String(r.proconfig), r.proname).toContain("search_path=");
    });
    it("grants: the two calls go to authenticated only; helpers and the links table go to nobody", async () => {
      await bad(null, "select public.league_curriculum_shape($1)", [VER], /permission denied/);
      await bad(ADMIN, "select * from quizbox_league.curriculum_tree('{}'::jsonb)", [], /permission denied/);
      await bad(ADMIN, "select quizbox_league.require_drilldown_admin()", [], /permission denied/);
      await bad(ADMIN, "select * from quizbox_league.question_indicator_links", [], /permission denied/);
      expect((await q<any>("select relrowsecurity from pg_class where oid = 'quizbox_league.question_indicator_links'::regclass"))[0].relrowsecurity).toBe(true);
    });
    it("the rollback removes everything it added and nothing else, and the migration can be applied again", async () => {
      const d = await newDb(CHAIN); const b = await fnHashes(d);
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect(await fnHashes(d)).toEqual(b);
      expect((await d.query<any>("select to_regclass('quizbox_league.question_indicator_links') t")).rows[0].t).toBeNull();
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(0);
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(1);
      await d.close();
    });
  });

  describe("access and arguments", () => {
    it("every flag it needs gates it, and so do the roles", async () => {
      const a = L();
      for (const f of FLAGS) {
        await flag(f, false);
        await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3)", [VER, a, P1], /QB_FEATURE_DISABLED/);
        await bad(ADMIN, "select public.league_curriculum_shape($1)", [VER], /QB_FEATURE_DISABLED/);
        await flag(f, true);
      }
      for (const who of [STAFF, MEMBER, SUSPENDED, a]) await bad(who, "select public.league_curriculum_drilldown($1,$2,$3)", [VER, a, P1], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_curriculum_drilldown($1,$2,$3)", [VER, a, P1], /permission denied/);
    });
    it("checks its arguments", async () => {
      const a = L();
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,null,$2)", [VER, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,null)", [VER, a], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,null,0)", [VER, a, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,null,null)", [VER, a, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,null,501)", [VER, a, P1], /LG_LIMIT_INVALID/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3)", [id(1), a, P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3)", [VER, a, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3)", [VER, a, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,$4)", [VER, a, P1, ART], /LG_NODE_NOT_IN_POLICY/);
      await bad(ADMIN, "select public.league_curriculum_shape($1,$2)", [VER, P_OTHER], /LG_PERIOD_MARKET/);
    });
    it("works on a draft version (any status), and returns the shape problems of a bad one instead of failing", async () => {
      const a = L();
      expect((await dd(ADMIN, DRAFT, a, P1)).status).toBe("DRAFT");
      const x = await dd(ADMIN, VER, a, P1);
      expect(x).toMatchObject({ version_id: VER, version_no: 1, status: "APPROVED", period_id: P1, learner_user_id: a });
      const policy = await mkPolicy();
      const raw = (await q<any>("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,1,$2::jsonb,$3::date,$4::uuid,array[$4::uuid]) returning id",
        [policy, JSON.stringify({ schema_version: 1, sample_cap: 0, level_codes: ["B7"], required_subjects: [] }), D(1), ADMIN]))[0].id as string;
      const r = await dd(ADMIN, raw, a, P1);
      expect(r.problems.length).toBeGreaterThan(0); expect(r.children).toBeUndefined();
    });
  });

  describe("the hierarchy, one level at a time", () => {
    it("clicking a subject retrieves its strands, a strand its sub-strands, a sub-strand its topics, a topic its indicators", async () => {
      const a = L();
      const root = await dd(ADMIN, VER, a, P1);
      expect(titles(root)).toEqual(["English", "Mathematics"]);
      expect(root.node).toBeNull();
      const m = await dd(ADMIN, VER, a, P1, MATH);
      expect(titles(m)).toEqual(["Strand A", "Strand B"]);
      expect(m.node.path.map((p: any) => p.title)).toEqual(["Mathematics"]);
      expect(m.node).toMatchObject({ node_id: MATH, node_type: "subject", depth: 0, subject_node_id: MATH });
      const sa = await dd(ADMIN, VER, a, P1, STA);
      expect(titles(sa)).toEqual(["Sub-strand A1"]); expect(sa.node).toMatchObject({ depth: 1, subject_node_id: MATH });
      const ssa = await dd(ADMIN, VER, a, P1, SSA);
      expect(titles(ssa)).toEqual(["Algebra", "Number"]);
      expect(ssa.node.path.map((p: any) => p.title)).toEqual(["Mathematics", "Strand A", "Sub-strand A1"]);
      const num = await dd(ADMIN, VER, a, P1, M1);
      expect(titles(num)).toEqual(["Counting", "Ordering"]);
      expect(num.children.every((c: any) => c.node_type === "learning_indicator" && c.has_children === false)).toBe(true);
      expect((await dd(ADMIN, VER, a, P1, STB)).children.map((c: any) => c.node_type)).toEqual(["topic", "topic"]);   // a strand may hold topics directly
      expect(kid(root, "Mathematics").has_children).toBe(true);
    });
    it("a node of another subject, or of no required subject, is refused rather than shown empty", async () => {
      await bad(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,$4)", [VER, L(), P1, SCI], /LG_NODE_NOT_IN_POLICY/);
    });
  });

  describe("the figures reconcile", () => {
    it("at every node, a node equals its own rows plus its children, and a child equals what its own page says", async () => {
      const a = L();
      await ans(a, I1, "CCW"); await ans(a, I2, "W"); await ans(a, M1, "C"); await ans(a, M2, "CC"); await ans(a, M3, "CW"); await ans(a, M4, "C"); await ans(a, STB, "C"); await ans(a, MATH, "W");
      await ans(a, E1, "CC"); await ans(a, E2, "W"); await ans(a, null, "CC");
      let visited = 0;
      const walk = async (node: string | null) => {
        const r = await dd(ADMIN, VER, a, P1, node);
        expect(r.reconciles, `node ${node}`).toBe(true); visited += 1;
        for (const c of r.children) {
          const next = await dd(ADMIN, VER, a, P1, c.node_id);
          expect(next.total, c.title).toEqual(c.total);
          await walk(c.node_id);
        }
      };
      await walk(null);
      expect(visited).toBeGreaterThan(12);
      const m = await dd(ADMIN, VER, a, P1, MATH);
      expect(m.total.answers).toBe(3 + 1 + 1 + 2 + 2 + 1 + 1 + 1);   // I1 3, I2 1, M1 1, M2 2, M3 2, M4 1, Strand B 1, Mathematics itself 1
      expect(m.own.answers).toBe(1);                                    // the one answer placed on the subject node itself
    });
    it("a subject's in-sample marks equal the subject mastery of slice J", async () => {
      const a = L();
      await ans(a, I1, "CCW"); await ans(a, M2, "CC"); await ans(a, M3, "CW"); await ans(a, M4, "W"); await ans(a, E1, "CC"); await ans(a, E3, "CWC");
      const root = await dd(ADMIN, VER, a, P1);
      const prev = await call<any>(ADMIN, "select public.league_mastery_preview($1,$2,$3)", [VER, a, P1]);
      for (const s of prev.subjects) {
        const c = root.children.find((x: any) => x.node_id === s.subject_node_id);
        expect(Number(c.total.in_sample_marks_awarded), s.title).toBe(Number(s.marks_awarded));
        expect(Number(c.total.in_sample_marks_available), s.title).toBe(Number(s.marks_available));
        expect(Number(c.total.in_sample), s.title).toBe(Number(s.counted_questions));
      }
      expect(prev.subjects.length).toBe(2);
    });
    it("the sample and the eligible evidence are two figures side by side: answers beyond a topic's quota are eligible but not in the sample", async () => {
      const a = L();
      await ans(a, M1, "CCCW");   // Number has a quota of 2: the two most recent answers (C, W) are in the sample
      const r = await dd(ADMIN, VER, a, P1, M1);
      expect(r.total.answers).toBe(4); expect(r.total.eligible).toBe(4); expect(Number(r.total.eligible_marks_awarded)).toBe(3);
      expect(r.total.in_sample).toBe(2); expect(Number(r.total.in_sample_marks_awarded)).toBe(1); expect(Number(r.total.in_sample_marks_available)).toBe(2);
      expect(Number(r.total.eligible_accuracy_pct)).toBe(75); expect(Number(r.total.in_sample_accuracy_pct)).toBe(50);
      expect(r.reconciles).toBe(true);
    });
    it("accuracy is rounded to the policy's decimals, in both figures", async () => {
      const a = L(); await ans(a, E1, "CCW");   // Reading has a quota of 3, so all three are in the sample: 2 of 3
      const r = await dd(ADMIN, VER, a, P1, E1);
      expect(r.total.in_sample).toBe(3); expect(Number(r.total.eligible_accuracy_pct)).toBe(66.67); expect(Number(r.total.in_sample_accuracy_pct)).toBe(66.67);
    });
    it("an answer that does not count (assisted) is in the answers but not in the eligible or sample figures", async () => {
      const a = L();
      await ans(a, M3, "CC"); await ans(a, M3, "C", { ind: "ASSISTED" });
      const r = await dd(ADMIN, VER, a, P1, M3);
      expect(r.total.answers).toBe(3); expect(r.total.eligible).toBe(2); expect(r.total.in_sample).toBe(2);
      expect(Number(r.total.eligible_marks_awarded)).toBe(2); expect(Number(r.total.eligible_marks_available)).toBe(2);   // the assisted answer's mark is not counted
      expect(r.rows.filter((x: any) => !x.counted).map((x: any) => x.reason)).toEqual(["ASSISTED_EVIDENCE"]);
    });
    it("evidence on no required subject is reported as unplaced at the top and never hidden", async () => {
      const a = L();
      await ans(a, null, "C"); await ans(a, ART1, "CC"); await ans(a, M2, "C");
      const root = await dd(ADMIN, VER, a, P1);
      expect(root.own.answers).toBe(3); expect(root.total.answers).toBe(4); expect(root.reconciles).toBe(true);
      expect(kid(root, "Mathematics").total.answers).toBe(1);
    });
  });

  describe("the evidence behind a node, and the missing evidence", () => {
    it("an indicator lists exactly its own answers, and a sibling does not", async () => {
      const a = L();
      await ans(a, I1, "CW"); await ans(a, I2, "C");
      const r1 = await dd(ADMIN, VER, a, P1, I1), r2 = await dd(ADMIN, VER, a, P1, I2);
      expect(r1.rows.map((x: any) => x.outcome)).toEqual(["CORRECT", "INCORRECT"]);
      expect(r2.rows.map((x: any) => x.outcome)).toEqual(["CORRECT"]);
      expect(new Set([...r1.rows, ...r2.rows].map((x: any) => x.ledger_id)).size).toBe(3);
      expect(r1.rows.every((x: any) => x.shared === false)).toBe(true);
      const own = await q<any>("select question_id from quizbox_league.evidence_ledger where learner_user_id = $1 and curriculum_node_id = $2", [a, I1]);
      expect(r1.rows.map((x: any) => x.question_id).sort()).toEqual(own.map((x) => x.question_id).sort());
    });
    it("a listing is capped by the limit and keeps the oldest first", async () => {
      const a = L(); await ans(a, I1, "CCCCC");
      const r = await dd(ADMIN, VER, a, P1, I1, 2);
      expect(r.rows.length).toBe(2); expect(r.total.answers).toBe(5);
      expect(r.rows[0].occurred_at < r.rows[1].occurred_at).toBe(true);
      const oldest = await q<any>("select id from quizbox_league.evidence_ledger where learner_user_id = $1 and curriculum_node_id = $2 order by occurred_at, id limit 2", [a, I1]);
      expect(r.rows.map((x: any) => x.ledger_id)).toEqual(oldest.map((x) => x.id));
    });
    it("an unassessed indicator shows no answers and a null accuracy, never zero", async () => {
      const a = L(); await ans(a, I1, "C");
      const r = await dd(ADMIN, VER, a, P1, M1);
      const ordering = kid(r, "Ordering");
      expect(ordering.total.answers).toBe(0); expect(ordering.total.eligible).toBe(0);
      expect(ordering.total.eligible_accuracy_pct).toBeNull(); expect(ordering.total.in_sample_accuracy_pct).toBeNull();
      const lone = await dd(ADMIN, VER, L(), P1);   // a learner with no evidence at all
      for (const c of lone.children) { expect(c.total.answers).toBe(0); expect(c.total.eligible_accuracy_pct).toBeNull(); }
      expect(lone.reconciles).toBe(true);
    });
    it("a wrong answer is evidence: zero marks of one available is an accuracy of 0, not a missing one", async () => {
      const a = L(); await ans(a, I2, "W");
      const r = await dd(ADMIN, VER, a, P1, I2);
      expect(Number(r.total.eligible_accuracy_pct)).toBe(0); expect(r.total.eligible).toBe(1);
    });
  });

  describe("indicators that share a question (OD-30): the marks count once", () => {
    it("a linked question is listed under the other indicator, marked shared, and changes no total anywhere", async () => {
      const a = L();
      const qid = await ev(a, I1, "CORRECT"); await ans(a, I1, "W"); await ans(a, I2, "W");
      const read = async () => ({ root: await dd(ADMIN, VER, a, P1), m1: await dd(ADMIN, VER, a, P1, M1), i1: await dd(ADMIN, VER, a, P1, I1), i2: await dd(ADMIN, VER, a, P1, I2) });
      const b = await read();
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I2]);
      const c = await read();
      expect(c.root.total).toEqual(b.root.total); expect(c.m1.total).toEqual(b.m1.total); expect(c.i1.total).toEqual(b.i1.total); expect(c.i2.total).toEqual(b.i2.total);
      expect(c.i2.rows.length).toBe(2);   // its own answer and the shared one, not the other answer of the first indicator
      expect(c.i2.rows.filter((x: any) => x.shared).length).toBe(1);
      expect(c.i2.rows.find((x: any) => x.shared).question_id).toBe(qid);
      expect(c.i2.total.answers).toBe(1);   // only its own answer
      expect(c.i1.rows.every((x: any) => !x.shared)).toBe(true);
      expect((await dd(ADMIN, VER, a, P1, M2)).rows).toEqual([]);   // a link places the answer under its own indicator only, not under every other node
      expect(c.m1.reconciles && c.root.reconciles && c.i2.reconciles).toBe(true);
    });
    it("a link to the question's own node adds nothing (its row is not listed twice)", async () => {
      const a = L(); const qid = await ev(a, I1, "CORRECT");
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I1]);
      expect((await dd(ADMIN, VER, a, P1, I1)).rows.length).toBe(1);
    });
  });

  describe("the links table", () => {
    it("holds one row per question and indicator, and a deleted question or node takes its links with it", async () => {
      const qid = await newQ();
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I1]);
      await expect(q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I1])).rejects.toThrow(/duplicate key/);
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I2]);   // the same question may evidence another indicator
      await q("delete from public.questions where id = $1", [qid]);
      expect(Number((await q<any>("select count(*)::int n from quizbox_league.question_indicator_links where question_id = $1", [qid]))[0].n)).toBe(0);
      const node = id(9990), qid2 = await newQ();
      await q("insert into public.curriculum_nodes values ($1,$2,'learning_indicator','Spare')", [node, M2]);
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid2, node]);
      await q("delete from public.curriculum_nodes where id = $1", [node]);
      expect(Number((await q<any>("select count(*)::int n from quizbox_league.question_indicator_links where question_id = $1", [qid2]))[0].n)).toBe(0);
    });
  });

  describe("a subject inside another required subject belongs to the nearer one", () => {
    it("Biology's answers are Biology's, not Science's, and both reconcile", async () => {
      const v = await policyWith(P({ required_subjects: [{ subject_node_id: SCI, weight: 50 }, { subject_node_id: BIO, weight: 50 }] }));
      const a = L(); await ans(a, S1, "CC"); await ans(a, B1, "CCC");
      const root = await dd(ADMIN, v, a, P1);
      expect(kid(root, "Science").total.answers).toBe(2); expect(kid(root, "Biology").total.answers).toBe(3); expect(root.reconciles).toBe(true);
      const sci = await dd(ADMIN, v, a, P1, SCI);
      expect(titles(sci)).toEqual(["Matter"]); expect(sci.reconciles).toBe(true);
    });
  });

  describe("nothing is written, and the answer is repeatable", () => {
    it("writes no audit row, ledger row, setting, link or time row, and gives the same answer twice", async () => {
      const a = L(); await ans(a, I1, "CW");
      const s0 = await snapshot();
      const r1 = await dd(ADMIN, VER, a, P1, M1); const r2 = await dd(ADMIN, VER, a, P1, M1);
      await call(ADMIN, "select public.league_curriculum_shape($1)", [VER]);
      expect(r2).toEqual(r1); expect(await snapshot()).toEqual(s0);
    });
  });

  describe("the shape report: counts only", () => {
    it("counts the nodes by type and how many have bank questions and evidence", async () => {
      const a = L(); await ans(a, I1, "C");
      const r = await call<any>(ADMIN, "select public.league_curriculum_shape($1,$2)", [VER, P1]);
      expect(r.nodes).toBe(14); expect(r.max_depth).toBe(4);
      expect(r).toMatchObject({ version_id: VER, version_no: 1, status: "APPROVED", period_id: P1 });
      expect(r.by_type.map((x: any) => x.node_type)).toEqual(["learning_indicator", "strand", "sub_strand", "subject", "topic"]);
      expect(r.by_subject.map((x: any) => x.title)).toEqual(["English", "Mathematics"]);
      const t = (type: string) => r.by_type.find((x: any) => x.node_type === type);
      expect([t("subject").nodes, t("strand").nodes, t("sub_strand").nodes, t("topic").nodes, t("learning_indicator").nodes]).toEqual([2, 2, 1, 7, 2]);
      expect(t("topic").with_bank_questions).toBe(7); expect(t("learning_indicator").with_bank_questions).toBe(0);
      const direct = Number((await q<any>("select count(distinct curriculum_node_id)::int n from quizbox_league.evidence_ledger where curriculum_node_id in ($1,$2)", [I1, I2]))[0].n);
      expect(t("learning_indicator").with_evidence).toBe(direct); expect(direct).toBeGreaterThan(0);
      const math = r.by_subject.find((x: any) => x.title === "Mathematics");
      expect([math.nodes, math.learning_indicators, math.with_bank_questions]).toEqual([10, 2, 4]);
    });
    it("counts only active, approved or validated questions, and only the evidence of its own market and the period asked for", async () => {
      const ind = async (period: string | null = null) => (await call<any>(ADMIN, "select public.league_curriculum_shape($1,$2)", [VER, period])).by_type;
      const t = (r: any[], type: string) => r.find((x) => x.node_type === type);
      expect(t(await ind(), "learning_indicator").with_bank_questions).toBe(0);
      const mk = async (node: string, status: string, validation: string) => { nq += 1; await q("insert into public.questions(id, curriculum_node_id, status, validation_status) values ($1,$2,$3,$4)", [Q(nq), node, status, validation]); };
      await mk(I2, "inactive", "approved"); await mk(I2, "active", "review");
      expect(t(await ind(), "learning_indicator").with_bank_questions).toBe(0);   // neither an inactive nor an unreviewed question counts
      await mk(I1, "active", "validated");
      expect(t(await ind(), "learning_indicator").with_bank_questions).toBe(1);   // a validated one does
      // evidence on a sub-strand in a second term of the same market, and on a strand by a learner of another market
      const P2 = (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2026/2027',1,'2026-09-01','2026-12-15') returning id", [GH]))[0].id as string;
      const before = t(await ind(), "sub_strand").with_evidence, beforeStrand = t(await ind(), "strand").with_evidence;
      await ev(L(), SSA, "CORRECT", { at: "2026-10-05T10:00:00Z" });
      expect(t(await ind(P1), "sub_strand").with_evidence).toBe(before);       // not in term 1
      expect(t(await ind(P2), "sub_strand").with_evidence).toBe(1);
      expect(t(await ind(), "sub_strand").with_evidence).toBe(before + 1);
      const foreign = U(61);
      await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [foreign, OTHER_MARKET]);
      await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7','2025-09-01','VERIFIED','ADMIN')", [foreign, OTHER_MARKET, SCHOOL_A]);
      await ev(foreign, STA, "CORRECT");
      expect(t(await ind(), "strand").with_evidence).toBe(beforeStrand);        // the other market's answer on Strand A is not counted
    });
    it("names no learner and gives no learner's figure", async () => {
      const r = JSON.stringify(await call<any>(ADMIN, "select public.league_curriculum_shape($1)", [VER]));
      expect(r).not.toMatch(/learner|marks_awarded|accuracy/);
      for (let n = 1; n <= 60; n++) expect(r).not.toContain(U(n));
    });
  });
});
