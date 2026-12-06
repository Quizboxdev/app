import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 04 (slice O): evidence sufficiency and coverage per curriculum node, and the thresholds behind them. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I),
// the subject mastery (J), the drill-down (N) and this migration are applied unchanged on isolated PostgreSQL. public.* tables are STAND-INS with only the columns the migrations read: the real curriculum tree, the real question bank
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
const DRILLDOWN = "supabase/migrations/20261205060000_league_curriculum_drilldown.sql";
const MIGRATION = "supabase/migrations/20261205070000_league_curriculum_sufficiency.sql";
const ROLLBACK = "supabase/rollback/league_curriculum_sufficiency.sql";
const UPTO_MASTERY = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY];
const CHAIN = [...UPTO_MASTERY, DRILLDOWN];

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
const NEW_FLAG = "flags.league_curriculum_sufficiency";
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_curriculum_drilldown", NEW_FLAG];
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

let P1 = "", P_OTHER = "", VER = "", DRAFT = "", VER_U = "";
let learner = 0;
const L = () => { learner += 1; if (learner > 60) throw new Error("out of learners"); return U(learner); };
const sf = (user: string | null, version: string, who: string, period: string, node: string | null = null, on: string | null = null) =>
  call<any>(user, "select public.league_curriculum_sufficiency($1,$2,$3,$4,$5)", [version, who, period, node, on]);
const kid = (r: any, title: string) => r.children.find((c: any) => c.title === title);
const titles2 = (r: any) => r.children.map((c: any) => c.title);
const states = (r: any) => Object.fromEntries(r.children.map((c: any) => [c.title, c.evidence.state]));
const setTh = (user: string | null, market: string, params: unknown, from: string, reason = "Owner decision for the pilot") =>
  call<any>(user, "select public.league_curriculum_thresholds_set($1,$2::jsonb,$3::date,$4)", [market, JSON.stringify(params), from, reason]);
const getTh = (user: string | null, market: string, on: string | null = null) => call<any>(user, "select public.league_curriculum_thresholds_get($1,$2)", [market, on]);
const DEFAULTS = { schema_version: 1, min_distinct_questions: 3, min_distinct_days: 2, verified_accuracy_pct: 80, deficiency_accuracy_pct: 50, independent_share_pct: 0 };
// Answers on two UTC days so the default two-day rule is met: the first answer on day one, the rest on day two.
const D1 = "2026-02-10T10:00:00Z", D2 = "2026-02-11T10:00:00Z";
const two = async (learner: string, node: string | null, pattern: string, o: { ind?: string } = {}) => {
  let n = 0; for (const c of pattern) { await ev(learner, node, c === "C" ? "CORRECT" : "INCORRECT", { ...o, at: new Date(new Date(n === 0 ? D1 : D2).getTime() + n * 60_000).toISOString() }); n += 1; }
};
const snapshot = async () => ({ audit: await count("public.audit_logs"), ledger: await count("quizbox_league.evidence_ledger"), settings: await count("public.platform_settings"), links: await count("quizbox_league.question_indicator_links"),
  ttf: await count("quizbox_league.question_ttf"), thresholds: await count("quizbox_league.curriculum_thresholds") });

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
  VER_U = await policyWith(P({ unknown_independence_before: "2030-01-01" }));
}, 120_000);
afterAll(async () => { await db.close(); });


describe("slice O: evidence sufficiency and coverage per curriculum node", () => {
  describe("installed OFF, nothing else changed", () => {
    it("refuses to install without the drill-down of slice N", async () => {
      const d = await newDb(UPTO_MASTERY);
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/);
      await d.close();
    });
    it("seeds one flag, false, and the new table is empty", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      const flags = (await d.query<any>("select key, value from public.platform_settings where key like 'flags.league_curriculum_suff%'")).rows;
      expect(flags).toEqual([{ key: NEW_FLAG, value: false }]);
      expect(Number((await d.query<any>("select count(*)::int n from quizbox_league.curriculum_thresholds")).rows[0].n)).toBe(0);
      await d.close();
    });
    it("changes no function that existed before (each body is byte for byte the same)", async () => {
      const after = new Map((await fnHashes(db)).map((x) => [x.sig, x.h]));
      expect(before.length).toBeGreaterThan(100);
      for (const b of before) expect(after.get(b.sig), b.sig).toBe(b.h);
    });
    it("adds exactly three public functions", async () => {
      const added = (await fnHashes(db)).map((x) => x.sig).filter((s) => !before.some((b) => b.sig === s) && s.startsWith("league_"));
      expect(added.sort()).toEqual(["league_curriculum_sufficiency(uuid,uuid,uuid,uuid,date)", "league_curriculum_thresholds_get(uuid,date)", "league_curriculum_thresholds_set(uuid,jsonb,date,text)"]);
    });
    it("only the setter writes: everything else is STABLE or IMMUTABLE, and every function pins its search_path", async () => {
      const names = ["curriculum_state", "curriculum_threshold_defaults", "curriculum_threshold_problems", "curriculum_thresholds_for", "curriculum_evidence", "curriculum_evidence_json", "curriculum_sufficiency_json",
        "require_sufficiency_admin", "league_curriculum_thresholds_get", "league_curriculum_sufficiency", "league_curriculum_thresholds_set", "curriculum_thresholds_guard"];
      const rows = await q<any>("select proname, provolatile, proconfig from pg_proc where proname = any($1::text[])", [names]);
      expect(rows.length).toBe(12);
      for (const r of rows) {
        expect(String(r.proconfig), r.proname).toContain("search_path=");
        if (!["league_curriculum_thresholds_set", "curriculum_thresholds_guard"].includes(r.proname)) expect(r.provolatile === "s" || r.provolatile === "i", r.proname).toBe(true);
        else expect(r.provolatile, r.proname).toBe("v");
      }
    });
    it("grants: the three calls go to authenticated only; helpers and the thresholds table go to nobody", async () => {
      await bad(null, "select public.league_curriculum_thresholds_get($1)", [GH], /permission denied/);
      await bad(null, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'a long enough reason')", [GH, TODAY], /permission denied/);
      await bad(ADMIN, "select quizbox_league.curriculum_threshold_defaults()", [], /permission denied/);
      await bad(ADMIN, "select quizbox_league.require_sufficiency_admin()", [], /permission denied/);
      await bad(ADMIN, "select quizbox_league.curriculum_thresholds_for($1,$2::date)", [GH, TODAY], /permission denied/);
      await bad(ADMIN, "select * from quizbox_league.curriculum_thresholds", [], /permission denied/);
      expect((await q<any>("select relrowsecurity from pg_class where oid = 'quizbox_league.curriculum_thresholds'::regclass"))[0].relrowsecurity).toBe(true);
    });
    it("the rollback removes everything it added and nothing else, and the migration can be applied again", async () => {
      const d = await newDb(CHAIN); const b = await fnHashes(d);
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect(await fnHashes(d)).toEqual(b);
      expect((await d.query<any>("select to_regclass('quizbox_league.curriculum_thresholds') t")).rows[0].t).toBeNull();
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(0);
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = $1", [NEW_FLAG])).rows[0].n).toBe(1);
      await d.close();
    });
  });

  describe("access and arguments", () => {
    it("every flag it needs gates all three calls, and so do the roles", async () => {
      const a = L();
      for (const f of FLAGS) {
        await flag(f, false);
        await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3)", [VER, a, P1], /QB_FEATURE_DISABLED/);
        await bad(ADMIN, "select public.league_curriculum_thresholds_get($1)", [GH], /QB_FEATURE_DISABLED/);
        await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'a long enough reason')", [GH, TODAY], /QB_FEATURE_DISABLED/);
        await flag(f, true);
      }
      for (const who of [STAFF, MEMBER, SUSPENDED, a]) {
        await bad(who, "select public.league_curriculum_sufficiency($1,$2,$3)", [VER, a, P1], /LG_NOT_AUTHORISED/);
        await bad(who, "select public.league_curriculum_thresholds_get($1)", [GH], /LG_NOT_AUTHORISED/);
        await bad(who, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'a long enough reason')", [GH, TODAY], /LG_NOT_AUTHORISED/);
      }
    });
    it("checks its arguments", async () => {
      const a = L();
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,null,$2)", [VER, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,null)", [VER, a], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3)", [id(1), a, P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3)", [VER, a, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3)", [VER, a, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3,$4)", [VER, a, P1, ART], /LG_NODE_NOT_IN_POLICY/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_get(null)", [], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set(null,'{}'::jsonb,$1::date,'a long enough reason')", [TODAY], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,null,$2::date,'a long enough reason')", [GH, TODAY], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,null,'a long enough reason')", [GH], /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,null)", [GH, TODAY], /LG_REASON_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'too short')", [GH, TODAY], /LG_REASON_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'         x        ')", [GH, TODAY], /LG_REASON_REQUIRED/);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'a long enough reason')", [id(1), TODAY], /LG_MARKET_NOT_FOUND/);
    });
    it("works on a draft version, and returns the shape problems of a bad one instead of failing", async () => {
      const a = L();
      expect((await sf(ADMIN, DRAFT, a, P1)).children.length).toBe(2);
      const x = await sf(ADMIN, VER, a, P1);
      expect(x).toMatchObject({ version_id: VER, period_id: P1, learner_user_id: a, problems: [] });
      const policy = await mkPolicy();
      const raw = (await q<any>("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,1,$2::jsonb,$3::date,$4::uuid,array[$4::uuid]) returning id",
        [policy, JSON.stringify({ schema_version: 1, sample_cap: 0, level_codes: ["B7"], required_subjects: [] }), D(1), ADMIN]))[0].id as string;
      const r = await sf(ADMIN, raw, a, P1);
      expect(r.problems.length).toBeGreaterThan(0); expect(r.children).toBeUndefined();
    });
  });

  describe("the thresholds", () => {
    it("with no version set, the defaults apply and the answer says so", async () => {
      expect(await getTh(ADMIN, GH)).toEqual({ source: "DEFAULTS", version_id: null, version_no: null, effective_from: null, parameters: DEFAULTS });
      expect((await sf(ADMIN, VER, L(), P1)).thresholds).toEqual({ source: "DEFAULTS", version_id: null, version_no: null, effective_from: null, parameters: DEFAULTS });
    });
    it("every parameter is checked, and the unknown ones are named", async () => {
      const bads: [Record<string, unknown>, string][] = [
        [{ min_distinct_questions: 1 }, "MIN_QUESTIONS"], [{ min_distinct_questions: 101 }, "MIN_QUESTIONS"], [{ min_distinct_questions: 2.5 }, "MIN_QUESTIONS"], [{ min_distinct_questions: "3" }, "MIN_QUESTIONS"],
        [{ min_distinct_days: 0 }, "MIN_DAYS"], [{ min_distinct_days: 61 }, "MIN_DAYS"], [{ min_distinct_days: 1.5 }, "MIN_DAYS"], [{ min_distinct_days: null }, "MIN_DAYS"],
        [{ verified_accuracy_pct: 0 }, "VERIFIED_ACCURACY"], [{ verified_accuracy_pct: 101 }, "VERIFIED_ACCURACY"], [{ verified_accuracy_pct: "high" }, "VERIFIED_ACCURACY"],
        [{ deficiency_accuracy_pct: -1 }, "DEFICIENCY_ACCURACY"], [{ deficiency_accuracy_pct: 101 }, "DEFICIENCY_ACCURACY"], [{ deficiency_accuracy_pct: true }, "DEFICIENCY_ACCURACY"],
        [{ deficiency_accuracy_pct: 90 }, "DEFICIENCY_ABOVE_VERIFIED"], [{ verified_accuracy_pct: 40 }, "DEFICIENCY_ABOVE_VERIFIED"],
        [{ independent_share_pct: -1 }, "INDEPENDENT_SHARE"], [{ independent_share_pct: 101 }, "INDEPENDENT_SHARE"], [{ independent_share_pct: [] }, "INDEPENDENT_SHARE"],
        [{ mastery_pct: 80 }, "UNKNOWN_KEY"],
      ];
      for (const [p, code] of bads) {
        await as(ADMIN);
        try {
          await expect(db.query("select public.league_curriculum_thresholds_set($1,$2::jsonb,$3::date,'a long enough reason')", [GH, JSON.stringify(p), TODAY]), JSON.stringify(p)).rejects.toThrow(/LG_THRESHOLDS_INVALID/);
        } finally { await db.exec("reset role"); }
        const probs = await q<any>("select quizbox_league.curriculum_threshold_problems($1::jsonb) p", [JSON.stringify(p)]);
        expect(probs[0].p.map((x: any) => x.code), JSON.stringify(p)).toContain(code);
      }
      expect((await q<any>("select quizbox_league.curriculum_threshold_problems('[]'::jsonb) p"))[0].p).toEqual([{ code: "NOT_AN_OBJECT" }]);
      expect((await q<any>("select quizbox_league.curriculum_threshold_problems('{}'::jsonb) p"))[0].p).toEqual([]);
      expect((await q<any>("select quizbox_league.curriculum_threshold_problems(null) p"))[0].p).toEqual([]);
      expect((await q<any>("select quizbox_league.curriculum_threshold_problems($1::jsonb) p", [JSON.stringify({ min_distinct_questions: 2, min_distinct_days: 60, verified_accuracy_pct: 100, deficiency_accuracy_pct: 100, independent_share_pct: 100 })]))[0].p).toEqual([]);
      expect(await count("quizbox_league.curriculum_thresholds")).toBe(0);
    });
    it("a version stores every parameter (the defaults merged in), a hash, the reason and who wrote it, with one audit entry", async () => {
      const a0 = await count("public.audit_logs");
      const r = await setTh(ADMIN, OTHER_MARKET, { min_distinct_days: 3 }, D(-30), "  Owner decision after the pilot  ");
      expect(r).toMatchObject({ version_no: 1, effective_from: D(-30), parameters: { ...DEFAULTS, min_distinct_days: 3 } });
      expect(r.content_hash).toBe((await q<any>("select md5($1::jsonb::text) h", [JSON.stringify(r.parameters)]))[0].h);
      const row = (await q<any>("select * from quizbox_league.curriculum_thresholds where id = $1", [r.version_id]))[0];
      expect(row).toMatchObject({ market_id: OTHER_MARKET, version_no: 1, reason: "Owner decision after the pilot", created_by: ADMIN, content_hash: r.content_hash });
      expect(row.parameters).toEqual({ ...DEFAULTS, min_distinct_days: 3 });
      expect(await count("public.audit_logs")).toBe(a0 + 1);
      expect((await q<any>("select action, entity_type, entity_id, details from public.audit_logs order by created_at desc, id limit 1"))[0]).toMatchObject({ action: "league.curriculum_thresholds_set", entity_type: "curriculum_thresholds", entity_id: r.version_id, details: { market_id: OTHER_MARKET, version_no: 1, effective_from: D(-30) } });
      expect(await getTh(ADMIN, OTHER_MARKET)).toMatchObject({ source: "VERSION", version_id: r.version_id, version_no: 1, effective_from: D(-30), content_hash: r.content_hash, parameters: { ...DEFAULTS, min_distinct_days: 3 } });
    });
    it("versions apply from their date: the highest number on or before the date wins, a later one waits, and an earlier date is refused", async () => {
      await setTh(ADMIN, OTHER_MARKET, { min_distinct_days: 4 }, D(-10));
      await setTh(ADMIN, OTHER_MARKET, { min_distinct_days: 5 }, D(10));
      const days = async (on: string | null) => (await getTh(ADMIN, OTHER_MARKET, on)).parameters.min_distinct_days;
      expect(await days(D(-40))).toBe(2);          // before the first version: the defaults
      expect((await getTh(ADMIN, OTHER_MARKET, D(-40))).source).toBe("DEFAULTS");
      expect(await days(D(-30))).toBe(3); expect(await days(D(-20))).toBe(3);
      expect(await days(D(-10))).toBe(4); expect(await days(null)).toBe(4);   // today: version 2, version 3 is still in the future
      expect(await days(D(9))).toBe(4); expect(await days(D(10))).toBe(5);
      await bad(ADMIN, "select public.league_curriculum_thresholds_set($1,'{}'::jsonb,$2::date,'a long enough reason')", [OTHER_MARKET, D(9)], /LG_THRESHOLDS_DATE_ORDER/);
      const same = await setTh(ADMIN, OTHER_MARKET, { min_distinct_days: 6 }, D(10));   // the same date is allowed, and the higher number wins
      expect(same.version_no).toBe(4); expect(await days(D(10))).toBe(6);
      expect(await count("quizbox_league.curriculum_thresholds")).toBe(4);
    });
    it("a market's versions touch only that market", async () => {
      expect((await getTh(ADMIN, GH)).source).toBe("DEFAULTS");
      expect((await getTh(ADMIN, OTHER_MARKET)).source).toBe("VERSION");
    });
    it("versions are append-only: update, delete and truncate are refused, even for the database owner", async () => {
      await expect(db.query("update quizbox_league.curriculum_thresholds set reason = 'something else entirely'")).rejects.toThrow(/LG_THRESHOLDS_IMMUTABLE/);
      await expect(db.query("delete from quizbox_league.curriculum_thresholds")).rejects.toThrow(/LG_THRESHOLDS_IMMUTABLE/);
      await expect(db.query("truncate quizbox_league.curriculum_thresholds")).rejects.toThrow(/LG_THRESHOLDS_IMMUTABLE/);
      await expect(db.query("insert into quizbox_league.curriculum_thresholds(market_id, version_no, parameters, content_hash, effective_from, reason) values ($1,1,'{}','x',$2,'a long enough reason')", [OTHER_MARKET, TODAY])).rejects.toThrow(/duplicate key/);
      await expect(db.query("insert into quizbox_league.curriculum_thresholds(market_id, version_no, parameters, content_hash, effective_from, reason) values ($1,9,'{}','x',$2,'short')", [GH, TODAY])).rejects.toThrow(/check constraint/);
      expect(await count("quizbox_league.curriculum_thresholds")).toBe(4);
    });
  });

  describe("the state of a node", () => {
    it("ONE correct answer never verifies, however correct", async () => {
      const a = L(); await ev(a, M1, "CORRECT");
      const r = await sf(ADMIN, VER, a, P1, SSA);
      expect(kid(r, "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 1, distinct_days: 1, marks_awarded: 1, marks_available: 1, accuracy_pct: 100, independent_share_pct: 100 });
    });
    it("enough questions on one day is still not enough: two days are needed", async () => {
      const a = L(); await ans(a, M1, "CCC");
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 3, distinct_days: 1 });
      const b = L(); await two(b, M1, "CCC");
      expect(kid(await sf(ADMIN, VER, b, P1, SSA), "Number").evidence).toMatchObject({ state: "VERIFIED", distinct_questions: 3, distinct_days: 2, accuracy_pct: 100 });
    });
    it("two days of two questions are still too few questions", async () => {
      const a = L(); await two(a, M1, "CC");
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 2, distinct_days: 2 });
    });
    it("days are UTC days: 23:30 and 00:30 across midnight are two days", async () => {
      const a = L();
      await ev(a, M1, "CORRECT", { at: "2026-02-10T23:30:00Z" }); await ev(a, M1, "CORRECT", { at: "2026-02-11T00:30:00Z" }); await ev(a, M1, "CORRECT", { at: "2026-02-11T05:00:00Z" });
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "VERIFIED", distinct_days: 2 });
    });
    it("enough evidence but a lower accuracy is DEVELOPING; exactly the verified accuracy is VERIFIED", async () => {
      const a = L(); await two(a, M1, "CCW");
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "DEVELOPING", accuracy_pct: 66.67, marks_awarded: 2, marks_available: 3 });
      const b = L(); await two(b, M1, "CCCW");
      expect(kid(await sf(ADMIN, VER, b, P1, SSA), "Number").evidence).toMatchObject({ state: "DEVELOPING", accuracy_pct: 75 });
      const c = L(); await two(c, M1, "CCCCW");
      expect(kid(await sf(ADMIN, VER, c, P1, SSA), "Number").evidence).toMatchObject({ state: "VERIFIED", accuracy_pct: 80 });
    });
    it("a node with no evidence is INSUFFICIENT_EVIDENCE with no accuracy, never zero", async () => {
      const a = L(); await two(a, M1, "CCC");
      const alg = kid(await sf(ADMIN, VER, a, P1, SSA), "Algebra");
      expect(alg.evidence).toEqual({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 0, distinct_days: 0, marks_awarded: 0, marks_available: 0, accuracy_pct: null, independent_share_pct: null });
      expect(alg.has_children).toBe(false); expect(alg.coverage).toEqual({ indicators: 0, verified: 0, developing: 0, insufficient_evidence: 0 });
      const root = await sf(ADMIN, VER, L(), P1);
      expect(root.node).toBeNull(); expect(states(root)).toEqual({ English: "INSUFFICIENT_EVIDENCE", Mathematics: "INSUFFICIENT_EVIDENCE" });
    });
    it("a question counts once, however often it is answered", async () => {
      const a = L(); const qid = await newQ(M1);
      await ev(a, M1, "CORRECT", { qid, at: D1 }); await ev(a, M1, "CORRECT", { qid, at: D2 }); await ev(a, M1, "CORRECT", { qid, at: "2026-02-12T10:00:00Z" });
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 1, distinct_days: 1, marks_available: 1 });
    });
    it("assisted answers are no evidence at all", async () => {
      const a = L(); await two(a, M1, "CCC", { ind: "ASSISTED" });
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 0, accuracy_pct: null });
    });
    it("answers over a topic's quota still count here (the sample is not the evidence)", async () => {
      const a = L(); await two(a, M3, "CCCCCC");   // Geometry has a quota of 2 in the sample
      expect(kid(await sf(ADMIN, VER, a, P1, STB), "Geometry").evidence).toMatchObject({ state: "VERIFIED", distinct_questions: 6, distinct_days: 2 });
    });
    it("answers outside the period, the market's levels or any required subject are not counted", async () => {
      const a = L(); await two(a, M1, "CC"); await ev(a, M1, "CORRECT", { at: "2026-06-01T10:00:00Z" }); await ev(a, ART1, "CORRECT");
      const r = await sf(ADMIN, VER, a, P1);
      expect(kid(r, "Mathematics").evidence).toMatchObject({ distinct_questions: 2 });
    });
    it("the independent share counts only answers marked independent, when the policy lets unknown ones count", async () => {
      const a = L();
      await ev(a, M1, "CORRECT", { at: D1 }); await ev(a, M1, "CORRECT", { at: D2 }); await ev(a, M1, "CORRECT", { at: D2, ind: "UNKNOWN" });
      const dflt = await sf(ADMIN, VER, a, P1, SSA);                     // the default policy refuses UNKNOWN: two answers
      expect(kid(dflt, "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 2 });
      const r = await sf(ADMIN, VER_U, a, P1, SSA);                      // this policy lets old UNKNOWN answers count
      expect(kid(r, "Number").evidence).toMatchObject({ state: "VERIFIED", distinct_questions: 3, independent_share_pct: 66.67 });
    });
  });

  describe("the thresholds decide the state", () => {
    it("the answer says which thresholds were applied, and a version changes what the numbers mean", async () => {
      await setTh(ADMIN, GH, { min_distinct_questions: 2, min_distinct_days: 1 }, "2031-01-01");
      await setTh(ADMIN, GH, { min_distinct_questions: 2, min_distinct_days: 1, independent_share_pct: 100 }, "2032-01-01");
      await setTh(ADMIN, GH, { min_distinct_questions: 2, min_distinct_days: 1, verified_accuracy_pct: 100, deficiency_accuracy_pct: 100 }, "2033-01-01");
      const a = L(); await ans(a, M1, "CC");                                   // two correct answers on one day
      const now = await sf(ADMIN, VER, a, P1, SSA);
      expect(now.thresholds.source).toBe("DEFAULTS"); expect(kid(now, "Number").evidence.state).toBe("INSUFFICIENT_EVIDENCE");
      const y31 = await sf(ADMIN, VER, a, P1, SSA, "2031-06-01");
      expect(y31.thresholds).toMatchObject({ source: "VERSION", version_no: 1, effective_from: "2031-01-01", parameters: { min_distinct_questions: 2, min_distinct_days: 1, verified_accuracy_pct: 80 } });
      expect(kid(y31, "Number").evidence.state).toBe("VERIFIED");
      const b = L(); await ev(b, M1, "CORRECT", { at: D1 }); await ev(b, M1, "CORRECT", { at: D1, ind: "UNKNOWN" });
      expect(kid(await sf(ADMIN, VER_U, b, P1, SSA, "2031-06-01"), "Number").evidence.state).toBe("VERIFIED");
      const y32 = await sf(ADMIN, VER_U, b, P1, SSA, "2032-06-01");          // an independent share of 100 per cent is now required
      expect(y32.thresholds.version_no).toBe(2); expect(kid(y32, "Number").evidence).toMatchObject({ state: "DEVELOPING", independent_share_pct: 50 });
      const c = L(); await ans(c, M1, "CCCCW");
      expect(kid(await sf(ADMIN, VER, c, P1, SSA, "2031-06-01"), "Number").evidence.state).toBe("VERIFIED");
      expect(kid(await sf(ADMIN, VER, c, P1, SSA, "2033-06-01"), "Number").evidence).toMatchObject({ state: "DEVELOPING", accuracy_pct: 80 });
      expect((await sf(ADMIN, VER, c, P1, SSA, "2033-06-01")).thresholds.parameters).toMatchObject({ verified_accuracy_pct: 100, min_distinct_questions: 2, independent_share_pct: 0 });
    });
  });

  describe("edges of the state", () => {
    it("an independent share exactly at the required one passes", async () => {
      const a = L(); await ev(a, M1, "CORRECT", { at: D1 }); await ev(a, M1, "CORRECT", { at: D2 });
      const y = await sf(ADMIN, VER_U, a, P1, SSA, "2032-06-01");        // version 2 of Ghana: two questions, one day, an independent share of 100
      expect(y.thresholds.version_no).toBe(2); expect(kid(y, "Number").evidence).toMatchObject({ state: "VERIFIED", independent_share_pct: 100 });
    });
    it("answers with no marks available give no accuracy and are never verified", async () => {
      const a = L();
      for (let i = 0; i < 3; i++) {
        const qid = await newQ(M1);
        await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,'CORRECT',0::numeric,0,$4::uuid,null,$5::uuid,null,'INDEPENDENT','CONTROLLED')", [a, `zero-${a}-${i}`, i === 0 ? D1 : D2, qid, M1]);
      }
      expect(kid(await sf(ADMIN, VER, a, P1, SSA), "Number").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 3, marks_available: 0, accuracy_pct: null });
    });
    it("children come in title order, and a node names its subject", async () => {
      const a = L();
      expect(titles2(await sf(ADMIN, VER, a, P1))).toEqual(["English", "Mathematics"]);
      expect(titles2(await sf(ADMIN, VER, a, P1, SSA))).toEqual(["Algebra", "Number"]);
      expect(titles2(await sf(ADMIN, VER, a, P1, M1))).toEqual(["Counting", "Ordering"]);
      expect((await sf(ADMIN, VER, a, P1, STA)).node).toMatchObject({ subject_node_id: MATH, depth: 1, node_type: "strand", title: "Strand A" });
    });
  });

  describe("coverage: how many indicators below a node are verified", () => {
    it("counts each indicator on its own evidence, and a node's own evidence includes everything below it", async () => {
      const a = L();
      await two(a, I1, "CCC"); await two(a, I2, "CCW"); await two(a, M1, "CC");   // Counting verified, Ordering developing, two answers on the topic itself
      const ssa = await sf(ADMIN, VER, a, P1, SSA);
      const num = kid(ssa, "Number");
      expect(num.coverage).toEqual({ indicators: 2, verified: 1, developing: 1, insufficient_evidence: 0 });
      expect(num.evidence).toMatchObject({ distinct_questions: 8, marks_awarded: 7, marks_available: 8, accuracy_pct: 87.5, state: "VERIFIED" });
      const topic = await sf(ADMIN, VER, a, P1, M1);
      expect(topic.node).toMatchObject({ node_id: M1, node_type: "topic", depth: 3, coverage: { indicators: 2, verified: 1, developing: 1, insufficient_evidence: 0 } });
      expect(topic.node.path.map((p: any) => p.title)).toEqual(["Mathematics", "Strand A", "Sub-strand A1", "Number"]);
      expect(states(topic)).toEqual({ Counting: "VERIFIED", Ordering: "DEVELOPING" });
      expect(kid(topic, "Counting").coverage).toEqual({ indicators: 1, verified: 1, developing: 0, insufficient_evidence: 0 });
      expect(kid(topic, "Ordering").coverage).toEqual({ indicators: 1, verified: 0, developing: 1, insufficient_evidence: 0 });
      const math = await sf(ADMIN, VER, a, P1, MATH);
      expect(math.node.coverage).toEqual({ indicators: 2, verified: 1, developing: 1, insufficient_evidence: 0 });
      expect(kid(math, "Strand A").coverage.indicators).toBe(2); expect(kid(math, "Strand B").coverage.indicators).toBe(0);
      expect(kid(await sf(ADMIN, VER, a, P1), "Mathematics").coverage).toEqual({ indicators: 2, verified: 1, developing: 1, insufficient_evidence: 0 });
      expect(kid(await sf(ADMIN, VER, a, P1), "English").coverage).toEqual({ indicators: 0, verified: 0, developing: 0, insufficient_evidence: 0 });
    });
    it("an indicator with little or no evidence is counted as without enough evidence", async () => {
      const a = L(); await ev(a, I1, "CORRECT");
      const topic = await sf(ADMIN, VER, a, P1, M1);
      expect(topic.node.coverage).toEqual({ indicators: 2, verified: 0, developing: 0, insufficient_evidence: 2 });
      expect(states(topic)).toEqual({ Counting: "INSUFFICIENT_EVIDENCE", Ordering: "INSUFFICIENT_EVIDENCE" });
      expect(kid(topic, "Ordering").evidence.accuracy_pct).toBeNull();
    });
    it("a node that is itself an indicator reports itself, and has no children", async () => {
      const a = L(); await two(a, I1, "CCC");
      const ind = await sf(ADMIN, VER, a, P1, I1);
      expect(ind.children).toEqual([]);
      expect(ind.node).toMatchObject({ node_type: "learning_indicator", evidence: { state: "VERIFIED" }, coverage: { indicators: 1, verified: 1, developing: 0, insufficient_evidence: 0 } });
    });
    it("a node with no indicator below it still has its own state and says it has no indicators", async () => {
      const a = L(); await two(a, M3, "CCC");
      const geo = (await sf(ADMIN, VER, a, P1, STB));
      expect(kid(geo, "Geometry")).toMatchObject({ evidence: { state: "VERIFIED" }, coverage: { indicators: 0 } });
      expect(geo.node.evidence.state).toBe("VERIFIED"); expect(geo.node.coverage.indicators).toBe(0);
    });
    it("a question linked to a second indicator adds nothing to it (OD-30)", async () => {
      const a = L(); const qid = await ev(a, I1, "CORRECT", { at: D1 }); await ev(a, I1, "CORRECT", { at: D2 }); await ev(a, I1, "CORRECT", { at: D2 });
      await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [qid, I2]);
      const topic = await sf(ADMIN, VER, a, P1, M1);
      expect(kid(topic, "Ordering").evidence).toMatchObject({ state: "INSUFFICIENT_EVIDENCE", distinct_questions: 0 });
      expect(kid(topic, "Counting").evidence).toMatchObject({ state: "VERIFIED", distinct_questions: 3 });
      await q("delete from quizbox_league.question_indicator_links");
    });
    it("a nested subject's evidence goes to its nearer subject only, once", async () => {
      const a = L(); await two(a, B1, "CCC"); await two(a, S1, "CC");
      const vs = await policyWith(P({ required_subjects: [{ subject_node_id: SCI, weight: 60 }, { subject_node_id: BIO, weight: 40 }] }));
      const sci = await sf(ADMIN, vs, a, P1);
      expect(Object.keys(states(sci)).sort()).toEqual(["Biology", "Science"]);
      expect(kid(sci, "Biology").evidence).toMatchObject({ distinct_questions: 3 }); expect(kid(sci, "Science").evidence).toMatchObject({ distinct_questions: 2 });
    });
  });

  describe("reading writes nothing, and changes no other result", () => {
    it("the reading calls change no table, and give the same answer twice", async () => {
      const a = L(); await two(a, M1, "CCC"); const s0 = await snapshot();
      const x = await sf(ADMIN, VER, a, P1, SSA); const y = await sf(ADMIN, VER, a, P1, SSA);
      await getTh(ADMIN, GH); await sf(ADMIN, VER, a, P1);
      expect(x).toEqual(y); expect(await snapshot()).toEqual(s0);
    });
    it("setting thresholds writes one row and one audit entry, and moves no subject mastery", async () => {
      const a = L(); await two(a, M1, "CCCW"); await two(a, E1, "CCC");
      const mp = async () => call<any>(ADMIN, "select public.league_mastery_preview($1,$2,$3)", [VER, a, P1]);
      const m0 = await mp(); const s0 = await snapshot();
      await setTh(ADMIN, OTHER_MARKET, { verified_accuracy_pct: 90, deficiency_accuracy_pct: 60 }, D(20));
      expect(await snapshot()).toEqual({ ...s0, audit: s0.audit + 1, thresholds: s0.thresholds + 1 });
      expect(await mp()).toEqual(m0);
    });
  });
});
