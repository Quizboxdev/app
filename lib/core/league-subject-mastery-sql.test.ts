import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 (slice J): the counted sample, subject mastery and QMI. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I) and this migration are applied
// unchanged on isolated PostgreSQL. public.* tables are STAND-INS with only the columns the migrations read (curriculum_nodes, questions, ...): the real curriculum tree, the real question bank and real evidence are NOT exercised.
// Evidence is written through the ledger's own internal writer, exactly as the adapters do. Nothing here has been run on Preview or Production.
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
const MIGRATION = "supabase/migrations/20261205020000_league_subject_mastery.sql";
const ROLLBACK = "supabase/rollback/league_subject_mastery.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY];

const GH = id(1001), OTHER_MARKET = id(1002);
const ADMIN = id(1), ADMIN2 = id(2), SUSPENDED = id(4), STAFF = id(11), GUARDIAN = id(12), MEMBER = id(13);
const SCHOOL_A = id(201);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(20000 + n);
const AT1 = "2026-02-10T10:00:00Z", AT2 = "2026-10-05T10:00:00Z";

// The curriculum: Mathematics with four topics (one has a child indicator), English with three, Science with a subject (Biology) inside it, a subject that is not required, one with no topic, and Big with ten topics.
const MATH = id(9300), ENG = id(9400), SCI = id(9500), BIO = id(9510), OTHER = id(9700), EMPTY = id(9800), BIG = id(9600);
const M = ["", id(9311), id(9312), id(9313), id(9314)], M1_IND = id(9321);
const E = ["", id(9411), id(9412), id(9413)];
const S1 = id(9501), B1 = id(9511), B1A = id(9512), B1A_IND = id(9513), OT1 = id(9701);
const BIGT = (n: number) => id(9610 + n);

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
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${ADMIN2}','admin','active'),('${SUSPENDED}','admin','suspended'),('${STAFF}','user','active'),('${GUARDIAN}','user','active'),('${MEMBER}','user','active');
  insert into public.user_market_memberships values ('${MEMBER}','${GH}',true);
`;

// The live tables the earlier migrations read. questions carries the columns slice J reads: its node, its status and its editorial status.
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
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery"];
const newDb = async (upTo: string[]) => {
  const d = new PGlite();
  await d.exec(base); await d.exec(sources);
  for (const f of upTo) await d.exec(read(f));
  return d;
};

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// A policy of a sample of 8 questions: Mathematics (60) with four topics gives 2 questions each, English (40) with three topics gives 3, 3 and 2 (the remainder goes to the topics with the most questions in the bank).
const P = (over: Record<string, unknown> = {}) => ({ sample_cap: 8, level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 60 }, { subject_node_id: ENG, weight: 40 }], ...over });

let seq = 0;
const draft = (user: string | null, policy: string, params: unknown, date: string) => call<any>(user, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify(params), date]);
const mkPolicy = async (market: string = GH) => { seq += 1; return (await call<any>(ADMIN, "select public.league_policy_create($1,$2,$3)", [market, `pol-${seq}`, `Policy ${seq}`])).policy_id as string; };
const approveV = async (policy: string, params: unknown, day: number) => { const v = await draft(ADMIN, policy, params, D(day)); return (await call<any>(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id])); };
const policyWith = async (params: unknown = P(), market: string = GH) => {
  const policy = await mkPolicy(market); const v = await approveV(policy, params, 0);
  const code = (await q<any>("select code from quizbox_league.scoring_policies where id = $1", [policy]))[0].code as string;
  return { policy, version: v.version_id as string, code };
};
// A version written straight into the table (as the owner of the database could), for parameters the draft function refuses.
const rawVersion = async (params: Record<string, unknown>) => {
  const policy = await mkPolicy();
  const full = { schema_version: 1, coverage_threshold_pct: 100, time_floor_seconds: 1, time_cap_seconds: 300, score_decimals: 2, tiebreak_order: ["SCORE", "MEAN_TIME", "COMPLETION_DATE", "SHARED_RANK"], ...P(), ...params };
  return (await q<any>("insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values ($1,1,$2::jsonb,$3::date,$4::uuid,array[$4::uuid]) returning id", [policy, JSON.stringify(full), D(1), ADMIN]))[0].id as string;
};

// ---------------------------------------------------------------------------------------------------------------------------------- evidence
const defaultQuality: Record<string, string> = { ASSIGNMENT: "CONTROLLED", MOCK: "SELF_PACED", SPONSOR: "COMPETITION", PRACTICE: "SELF_PACED", CHALLENGE: "COMPETITION", INTERSCHOOL: "COMPETITION" };
let nq = 0;
// A question of the bank. Evidence questions get no node, so they never change what the blueprint sees; bank questions for a topic are made with `bank`.
const newQ = async (o: { node?: string | null; group?: string | null; status?: string; validation?: string | null } = {}) => {
  nq += 1;
  await q("insert into public.questions(id, curriculum_node_id, duplicate_group_id, status, validation_status) values ($1,$2,$3,$4,$5)", [Q(nq), o.node ?? null, o.group ?? null, o.status ?? "active", o.validation === undefined ? "approved" : o.validation]);
  return Q(nq);
};
const bank = async (node: string, n: number) => { for (let i = 0; i < n; i++) await newQ({ node }); };
type Ev = { q?: string | null; outcome?: string; ind?: string; quality?: string; at?: string; node?: string | null };
const ev = async (learner: string, source: string, ref: string, o: Ev = {}) => {
  const outcome = o.outcome ?? "CORRECT";
  const qid = o.q === undefined ? await newQ() : o.q;
  return q("select quizbox_league.ledger_append($1::uuid,$2,$3,$4::timestamptz,$5,$6::numeric,1,$7::uuid,null,$8::uuid,null,$9,$10)",
    [learner, source, ref, o.at ?? AT1, outcome, outcome === "CORRECT" ? 1 : 0, qid, o.node ?? null, o.ind ?? "INDEPENDENT", o.quality ?? defaultQuality[source]]);
};
const lid = async (ref: string) => (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id as string;
// The time of an answer as slice G1 stores it: the raw gap, and the gap clamped to 1..300 seconds
const ttf = async (ref: string, raw: number) => q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds, floor_seconds, cap_seconds) values ($1,$2,'SERVER_GAP',$3,$4,1,300)", [await lid(ref), id(1), Math.min(Math.max(raw, 1), 300), raw]);
let aseq = 0;
// Answers to a topic, oldest first, one minute apart: C correct, W wrong, U unanswered. `secs` is the raw time of each answer (one number for all, or one each).
const ans = async (learner: string, node: string, pattern: string, o: { at?: string; source?: string; ind?: string; secs?: number | number[]; node?: string } = {}) => {
  const refs: string[] = []; const t0 = new Date(o.at ?? AT1).getTime();
  for (let i = 0; i < pattern.length; i++) {
    aseq += 1; const ref = `a${aseq}`; refs.push(ref);
    await ev(learner, o.source ?? "ASSIGNMENT", ref, { node: o.node ?? node, at: new Date(t0 + i * 60_000).toISOString(), outcome: ({ C: "CORRECT", W: "INCORRECT", U: "UNANSWERED" } as Record<string, string>)[pattern[i]], ind: o.ind });
    if (o.secs !== undefined && pattern[i] !== "U") await ttf(ref, Array.isArray(o.secs) ? o.secs[i] : o.secs);
  }
  return refs;
};
const status = async (ref: string, integrity: string, eligibility: string) =>
  q("insert into quizbox_league.evidence_status_events(ledger_id, integrity_status, eligibility, reason) values ($1,$2,$3,'a review of this row')", [await lid(ref), integrity, eligibility]);
// A full Mathematics sample (two answers in each of the four topics), `pattern` per topic
const fullMath = async (learner: string, p1 = "CC", p2 = "CC", p3 = "CC", p4 = "CC", o: Parameters<typeof ans>[3] = {}) => { await ans(learner, M[1], p1, o); await ans(learner, M[2], p2, o); await ans(learner, M[3], p3, o); await ans(learner, M[4], p4, o); };
// A full English sample: 3, 3 and 2
const fullEng = async (learner: string, p1 = "CCC", p2 = "CCC", p3 = "CC", o: Parameters<typeof ans>[3] = {}) => { await ans(learner, E[1], p1, o); await ans(learner, E[2], p2, o); await ans(learner, E[3], p3, o); };

// ---------------------------------------------------------------------------------------------------------------------------------- readers
const mf = (user: string | null, learner: string, period: string, code: string, on: string | null = null) => call<any>(user, "select public.league_mastery_for($1,$2,$3,$4::date)", [learner, period, code, on]);
const mp = (user: string | null, version: string, learner: string, period: string | null = null) => call<any>(user, "select public.league_mastery_preview($1,$2,$3)", [version, learner, period]);
const bp = (user: string | null, version: string) => call<any>(user, "select public.league_mastery_blueprint($1)", [version]);
const mr = (user: string | null, version: string, period: string | null = null) => call<any>(user, "select public.league_mastery_report($1,$2)", [version, period]);
const subj = (r: any, node: string) => (r.subjects as any[]).find((s) => s.subject_node_id === node);
const topic = (s: any, node: string) => (s.topic_detail as any[]).find((t) => t.topic_node_id === node);
const codes = (r: any) => (r.problems as any[]).map((p) => p.code).sort();

let P1 = "", P2 = "", P_OTHER = "";
let main: { policy: string; version: string; code: string };
let learner = 0; const L = () => { learner += 1; return U(learner); };   // a learner of its own for every case

beforeAll(async () => {
  db = await newDb(CHAIN);
  await db.exec(read(MIGRATION));
  await q("insert into public.account_relationships values ($1,$2,'active',true,'granted',now() - interval '1 day',null)", [GUARDIAN, U(1)]);
  const per = async (market: string, year: string, from: string, to: string) =>
    (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,$2,1,$3,$4) returning id", [market, year, from, to]))[0].id as string;
  P1 = await per(GH, "2025/2026", "2026-01-05", "2026-04-10"); P2 = await per(GH, "2026/2027", "2026-09-01", "2026-12-15"); P_OTHER = await per(OTHER_MARKET, "2025/2026", "2026-01-05", "2026-04-10");
  for (let n = 1; n <= 60; n++) {
    const other = n >= 31 && n <= 34;
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), other ? OTHER_MARKET : GH]);
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7','2025-09-01','VERIFIED','ADMIN')", [U(n), other ? OTHER_MARKET : GH, SCHOOL_A]);
  }
  await q(`insert into public.curriculum_nodes values ('${MATH}',null,'subject','Mathematics'),('${ENG}',null,'subject','English'),('${SCI}',null,'subject','Science'),('${BIO}','${SCI}','subject','Biology'),('${OTHER}',null,'subject','Art'),
    ('${EMPTY}',null,'subject','Empty'),('${BIG}',null,'subject','Big'),
    ('${M[1]}','${MATH}','topic','Number'),('${M[2]}','${MATH}','topic','Algebra'),('${M[3]}','${MATH}','topic','Geometry'),('${M[4]}','${MATH}','topic','Data'),('${M1_IND}','${M[1]}','learning_indicator','Counting'),
    ('${E[1]}','${ENG}','topic','Reading'),('${E[2]}','${ENG}','topic','Grammar'),('${E[3]}','${ENG}','topic','Writing'),
    ('${S1}','${SCI}','topic','Matter'),('${B1}','${BIO}','topic','Cells'),('${B1A}','${B1}','topic','Cell parts'),('${B1A_IND}','${B1A}','learning_indicator','Nucleus'),('${OT1}','${OTHER}','topic','Drawing')`);
  for (let n = 1; n <= 10; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [BIGT(n), BIG, `Big topic ${n}`]);
  // the bank: Mathematics 3 questions in each topic (topic 1 also has one inactive and one not yet approved, topic 2 has a copy of one of its questions); English 5, 4 and 2; the Big topics 5 each
  for (const n of [1, 2, 3, 4]) await bank(M[n], 3);
  await newQ({ node: M[1], status: "inactive" }); await newQ({ node: M[1], validation: "review" }); await newQ({ node: M[2], group: "copy-1" }); await newQ({ node: M[2], group: "copy-1" });
  await bank(E[1], 5); await bank(E[2], 4); await bank(E[3], 2);
  for (let n = 1; n <= 10; n++) await bank(BIGT(n), 5);
  for (const f of FLAGS) await flag(f, true);
  TODAY = (await q<any>("select ((now() at time zone 'UTC')::date)::text d"))[0].d;
  main = await policyWith();
}, 120_000);
afterAll(async () => { await db.close(); });

describe("slice J: counted sample, subject mastery and QMI", () => {
  describe("installed OFF, nothing seeded, nothing existing changed", () => {
    it("ships with its flag false and adds no table", async () => {
      const d = await newDb(CHAIN);
      const tables = "select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1";
      const before = (await d.query<any>(tables)).rows;
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_mastery' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      expect((await d.query<any>(tables)).rows).toEqual(before);
      await d.close();
    });

    it("refuses every function with QB_FEATURE_DISABLED while its flag is off, and while any flag it needs is off", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      const calls = [`select public.league_mastery_for('${U(1)}','${id(1)}','abc',null)`, `select public.league_mastery_preview('${id(1)}','${U(1)}',null)`, `select public.league_mastery_blueprint('${id(1)}')`, `select public.league_mastery_report('${id(1)}',null)`];
      for (const missing of FLAGS) {
        await d.exec("reset role");
        await d.exec("update public.platform_settings set value = 'false'::jsonb");
        for (const k of FLAGS.filter((x) => x !== missing)) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
        await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
        for (const c of calls) await expect(d.query(c), `${missing} off: ${c}`).rejects.toThrow(/QB_FEATURE_DISABLED/);
      }
      await d.exec("reset role"); await d.close();
    });

    it("adds objects only: every function that existed before is byte for byte the same, and the question-family view is unchanged", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const d = await newDb(CHAIN); const before = (await d.query<any>(sig)).rows;
      const view = (await d.query<any>("select pg_get_viewdef('quizbox_league.evidence_with_family'::regclass) v")).rows[0].v;
      await d.exec(read(MIGRATION));
      const after = (await d.query<any>(sig)).rows;
      for (const b of before) expect(after.find((a: any) => a.s === b.s), b.s).toEqual(b);
      expect(after.length - before.length).toBe(13);
      expect((await d.query<any>("select pg_get_viewdef('quizbox_league.evidence_with_family'::regclass) v")).rows[0].v).toBe(view);
      await d.close();
    });

    it("can be applied twice", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION)); await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_mastery'")).rows[0].n).toBe(1);
      await d.close();
    });

    it("refuses to install on a database without slice I, the question times or the columns it reads", async () => {
      const noElig = await newDb(CHAIN.filter((f) => f !== ELIGIBILITY));
      await expect(noElig.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261205010000/); await noElig.close();
      const noTtf = await newDb(CHAIN.filter((f) => f !== TTF && f !== POLICY && f !== ELIGIBILITY));
      await expect(noTtf.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/); await noTtf.close();
      for (const col of ["validation_status", "status", "curriculum_node_id"]) {
        const d = await newDb(CHAIN); await d.exec(`alter table public.questions drop column ${col}`);
        await expect(d.exec(read(MIGRATION)), col).rejects.toThrow(new RegExp(`LG_SOURCE_SHAPE: the live tables lack: questions.${col}`)); await d.close();
      }
    }, 120_000);   // builds five databases with the whole chain, so it needs more than the default when the machine is busy

    it("can be rolled back: the functions and the flag go, the evidence and the policies stay", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      await d.exec(read(ROLLBACK));
      expect((await d.query<any>("select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'mastery\\_%' or p.proname like 'league\\_mastery\\_%'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_mastery'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select to_regclass('quizbox_league.evidence_ledger') t")).rows[0].t).toBe("quizbox_league.evidence_ledger");
      await d.exec(read(MIGRATION)); await d.close();
    });

    it("lets no browser role run a private function, and lets only signed-in users run the four readers", async () => {
      for (const fn of ["mastery_nodes(jsonb)", "mastery_structure(jsonb)", "mastery_sample(jsonb,uuid,uuid,uuid)", "mastery_subject_rows(jsonb,uuid,uuid,uuid)", "mastery_json(jsonb,uuid,uuid,uuid)", "mastery_report_json(jsonb,uuid,uuid)", "mastery_blueprint_json(jsonb)", "require_mastery_on()", "require_mastery_admin()"]) {
        for (const role of ["anon", "authenticated", "public"]) expect((await q<any>(`select has_function_privilege('${role}', 'quizbox_league.${fn}', 'execute') ok`))[0].ok, `${role} ${fn}`).toBe(false);
      }
      for (const fn of ["league_mastery_for(uuid,uuid,text,date)", "league_mastery_preview(uuid,uuid,uuid)", "league_mastery_blueprint(uuid)", "league_mastery_report(uuid,uuid)"]) {
        expect((await q<any>(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(true);
        expect((await q<any>(`select has_function_privilege('anon', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(false);
      }
    });
  });

  describe("the blueprint (OD-19): topics, quotas and what the bank can fill", () => {
    it("gives every topic of a subject the same quota when the sample divides evenly, and says the blueprint is system generated", async () => {
      const b = await bp(ADMIN, main.version);
      expect(b.problems).toEqual([]); expect(b.system_generated).toBe(true); expect(b.sample_cap).toBe(8);
      const m = subj(b, MATH);
      expect(m).toMatchObject({ title: "Mathematics", weight: 60, topics: 4, base_quota: 2, remainder: 0, required_questions: 8 });
      expect((m.topic_detail as any[]).map((t) => t.quota)).toEqual([2, 2, 2, 2]);
    });

    it("gives the remainder to the topics with the most questions in the bank: 8 over 3 topics is 3, 3 and 2", async () => {
      const e = subj(await bp(ADMIN, main.version), ENG);
      expect(e).toMatchObject({ topics: 3, base_quota: 2, remainder: 2, required_questions: 8 });
      expect(topic(e, E[1])).toMatchObject({ bank_families: 5, quota: 3 });
      expect(topic(e, E[2])).toMatchObject({ bank_families: 4, quota: 3 });
      expect(topic(e, E[3])).toMatchObject({ bank_families: 2, quota: 2 });
    });

    it("breaks a tie in the bank by topic id, so the blueprint never depends on the order rows were read", async () => {
      // a subject whose three topics have the same (empty) bank: the lowest ids take the remainder, whatever the titles say
      const t = [id(9901), id(9902), id(9903)];
      await q("insert into public.curriculum_nodes values ($1,null,'subject','Tied'), ($2,$1,'topic','Zed'), ($3,$1,'topic','Mid'), ($4,$1,'topic','Alpha')", [id(9900), t[0], t[1], t[2]]);
      const v = await rawVersion(P({ required_subjects: [{ subject_node_id: id(9900), weight: 100 }] }));
      const s = subj(await bp(ADMIN, v), id(9900));
      expect((s.topic_detail as any[]).map((x) => [x.title, x.quota])).toEqual([["Alpha", 2], ["Mid", 3], ["Zed", 3]]);
    });

    it("counts families of questions that are active and approved or validated, once each", async () => {
      const m = subj(await bp(ADMIN, main.version), MATH);
      expect(topic(m, M[1]).bank_families).toBe(3);   // one inactive and one still under review are not available
      expect(topic(m, M[2]).bank_families).toBe(4);   // three questions and one copy pair counted once
      await q("update public.questions set validation_status = 'VALIDATED' where curriculum_node_id = $1 and validation_status = 'review'", [M[1]]);
      expect(topic(subj(await bp(ADMIN, main.version), MATH), M[1]).bank_families).toBe(4);
      await q("update public.questions set validation_status = 'review' where curriculum_node_id = $1 and status = 'active' and validation_status = 'VALIDATED'", [M[1]]);
      expect(topic(subj(await bp(ADMIN, main.version), MATH), M[1]).bank_families).toBe(3);
    });

    it("says how much of the sample the bank can ever fill and which topics are short", async () => {
      const v = await rawVersion(P({ sample_cap: 8, required_subjects: [{ subject_node_id: ENG, weight: 100 }] }));
      await q("insert into public.curriculum_nodes values ($1,$2,'topic','No questions')", [id(9420), ENG]);   // a fourth topic with an empty bank
      const e = subj(await bp(ADMIN, v), ENG);
      expect(e).toMatchObject({ topics: 4, required_questions: 8, reachable_questions: 6 });   // 2+2+2+2 quotas against banks of 5, 4, 2 and 0
      expect(e.reachable_coverage_pct).toBe(75); expect(e.can_reach_threshold).toBe(false);
      expect(topic(e, id(9420))).toMatchObject({ bank_families: 0, quota: 2, short_by: 2 });
      expect(topic(e, E[3])).toMatchObject({ short_by: 0 });
      await q("delete from public.curriculum_nodes where id = $1", [id(9420)]);
    });

    it("places a topic inside the nearest required subject, and counts a topic inside a topic as a topic of its own", async () => {
      const v = await rawVersion(P({ required_subjects: [{ subject_node_id: SCI, weight: 50 }, { subject_node_id: BIO, weight: 50 }] }));
      const b = await bp(ADMIN, v);
      expect(subj(b, SCI)).toMatchObject({ topics: 1, required_questions: 8 });   // Biology's topics are Biology's
      expect(subj(b, BIO)).toMatchObject({ topics: 2, required_questions: 8 });   // Cells and Cell parts
      expect((subj(b, BIO).topic_detail as any[]).map((t) => t.quota)).toEqual([4, 4]);
    });

    it("lets an administrator read any version, a draft included, and shows what approval would still refuse", async () => {
      const policy = await mkPolicy();
      const d = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: MATH, weight: 50 }, { subject_node_id: EMPTY, weight: 30 }] }), D(3));
      const b = await bp(ADMIN2, d.version_id);
      expect(b.status).toBe("DRAFT");
      expect((b.content_problems as any[]).map((p) => p.code).sort()).toEqual(["SUBJECT_HAS_NO_TOPICS", "WEIGHTS_NOT_100"]);
      const e = subj(b, EMPTY);
      expect(e).toMatchObject({ topics: 0, required_questions: 0, reachable_coverage_pct: null, can_reach_threshold: false }); expect(e.topic_detail).toEqual([]);
    });

    it("returns the problems of a version whose shape is wrong, and nothing else", async () => {
      const v = await rawVersion({ mystery: 1 });
      const b = await bp(ADMIN, v);
      expect(codes(b)).toContain("UNKNOWN_KEY"); expect(b.subjects).toEqual([]);
    });

    it("is for administrators only, and a missing version is an error", async () => {
      await bad(MEMBER, "select public.league_mastery_blueprint($1)", [main.version], /LG_NOT_AUTHORISED/);
      await bad(SUSPENDED, "select public.league_mastery_blueprint($1)", [main.version], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_mastery_blueprint($1)", [main.version], /permission denied|LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_mastery_blueprint($1)", [id(1)], /LG_POLICY_VERSION_NOT_FOUND/);
    });
  });

  describe("subject mastery: the counted sample, accuracy, coverage and status", () => {
    const go = (u: string, version = main.version, period: string | null = null) => mp(ADMIN, version, u, period);

    it("is OFFICIAL when the sample is full: accuracy over the marks of the counted questions, with the denominator and the coverage beside it", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CW", "CC");   // U(1)
      const m = subj(await go(u), MATH);
      expect(m).toMatchObject({ status: "OFFICIAL", mastery: 87.5, accuracy_pct: 87.5, counted_questions: 8, required_questions: 8, coverage_pct: 100, topics: 4, topics_covered: 4, marks_awarded: 7, marks_available: 8, weight: 60 });
      expect(topic(m, M[3])).toMatchObject({ quota: 2, counted: 2, marks_awarded: 1, marks_available: 2 });
      expect(topic(m, M[1])).toMatchObject({ counted: 2, marks_awarded: 2 });
    });

    it("is PROVISIONAL when topics are missing: the accuracy is shown with its counts, the mastery is empty, and no topic is invented", async () => {
      const u = L(); await ans(u, M[1], "CC"); await ans(u, M[2], "C"); await ans(u, M[3], "W");
      const r = await go(u); const m = subj(r, MATH);
      expect(m).toMatchObject({ status: "PROVISIONAL", mastery: null, accuracy_pct: 75, counted_questions: 4, required_questions: 8, coverage_pct: 50, topics: 4, topics_covered: 3, marks_awarded: 3, marks_available: 4 });
      expect(topic(m, M[4])).toMatchObject({ counted: 0, marks_available: 0 });
      expect(r.qmi.status).toBe("PROVISIONAL");
    });

    it("never scales a provisional accuracy by its coverage: 4 of 4 right over half the sample is 100% accuracy and no mastery", async () => {
      const u = L(); await ans(u, M[1], "CC"); await ans(u, M[2], "CC");
      expect(subj(await go(u), MATH)).toMatchObject({ status: "PROVISIONAL", accuracy_pct: 100, mastery: null, coverage_pct: 50 });
    });

    it("makes a subject OFFICIAL at a lower coverage only when the policy says so, and exactly at the threshold", async () => {
      const half = await policyWith(P({ coverage_threshold_pct: 50 }));
      const a = L(); await ans(a, M[1], "CC"); await ans(a, M[2], "CC");   // 4 of 8 is exactly 50%
      expect(subj(await go(a, half.version), MATH)).toMatchObject({ status: "OFFICIAL", mastery: 100, counted_questions: 4, coverage_pct: 50 });
      const b = L(); await ans(b, M[1], "CC"); await ans(b, M[2], "C");   // 3 of 8 is 37.5%
      expect(subj(await go(b, half.version), MATH)).toMatchObject({ status: "PROVISIONAL", mastery: null, coverage_pct: 37.5 });
      expect(subj(await go(a), MATH).status).toBe("PROVISIONAL");   // the default policy asks for 100%
    });

    it("grades an unanswered question 0 and keeps it in the denominator (OD-17), without a time", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CU", { secs: 10 });
      const r = await go(u); const m = subj(r, MATH);
      expect(m).toMatchObject({ status: "OFFICIAL", mastery: 87.5, marks_awarded: 7, marks_available: 8, counted_questions: 8 });
      expect(m.time).toMatchObject({ timed_answers: 7, total_seconds: 70 });
      expect(r.evidence.in_sample).toBe(8);
    });

    it("keeps the most recent answers of a topic up to its quota, and says how many were over", async () => {
      const u = L(); await ans(u, M[1], "WWCC"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const r = await go(u); const m = subj(r, MATH);
      expect(topic(m, M[1])).toMatchObject({ counted: 2, marks_awarded: 2, marks_available: 2 });   // the later two, both right
      expect(m).toMatchObject({ mastery: 100, counted_questions: 8 });
      expect(r.evidence).toMatchObject({ rows: 10, eligible: 10, in_sample: 8, over_quota: 2, not_eligible: 0, not_in_a_required_topic: 0 });
    });

    it("counts the first answer of a question family, not a later better one (OD-15)", async () => {
      const u = L(); const g = "rep-" + u;
      const q1 = await newQ({ group: g }), q2 = await newQ({ group: g });
      await ev(u, "ASSIGNMENT", "rep-1", { q: q1, outcome: "INCORRECT", node: M[1], at: "2026-02-10T09:00:00Z" });
      await ev(u, "ASSIGNMENT", "rep-2", { q: q2, outcome: "CORRECT", node: M[1], at: "2026-02-10T09:30:00Z" });   // the same family, later and right
      await ans(u, M[1], "C"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const r = await go(u); const m = subj(r, MATH);
      expect(topic(m, M[1])).toMatchObject({ counted: 2, marks_awarded: 1 });
      expect(m).toMatchObject({ marks_awarded: 7, counted_questions: 8 });
      expect(r.evidence).toMatchObject({ rows: 9, eligible: 8, not_eligible: 1, in_sample: 8 });
    });

    it("leaves out what slice I leaves out: assisted answers, sources that do not count and flagged rows", async () => {
      const u = L(); await fullMath(u);
      await ans(u, M[1], "C", { ind: "ASSISTED" }); await ans(u, M[2], "C", { source: "PRACTICE" });
      const [flagged] = await ans(u, M[3], "W"); await status(flagged, "FLAGGED", "PENDING");
      const r = await go(u);
      expect(r.evidence).toMatchObject({ rows: 11, eligible: 8, not_eligible: 3, in_sample: 8 });
      expect(subj(r, MATH)).toMatchObject({ mastery: 100, counted_questions: 8 });
    });

    it("never puts an answer outside a required topic in a sample, and says how many there were", async () => {
      const u = L(); await fullMath(u);
      await ans(u, MATH, "C");                                              // the subject itself: above topic level
      await ev(u, "ASSIGNMENT", "no-node-" + u, { node: null });            // no node at all
      await ans(u, OT1, "C");                                               // a topic of a subject that is not required
      await ans(u, SCI, "C");
      const r = await go(u);
      expect(r.evidence).toMatchObject({ rows: 12, eligible: 12, in_sample: 8, not_in_a_required_topic: 4 });
      expect(subj(r, MATH)).toMatchObject({ counted_questions: 8, marks_available: 8 });
    });

    it("places an answer at a node below a topic in that topic", async () => {
      const u = L(); await ans(u, M[1], "CC", { node: M1_IND }); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const m = subj(await go(u), MATH);
      expect(topic(m, M[1])).toMatchObject({ counted: 2 }); expect(m.status).toBe("OFFICIAL");
    });

    it("places an answer in the nearest topic and the nearest required subject when topics and subjects are nested", async () => {
      const v = await policyWith(P({ required_subjects: [{ subject_node_id: SCI, weight: 50 }, { subject_node_id: BIO, weight: 50 }] }));
      const u = L(); await ans(u, B1A, "CCCC", { node: B1A_IND }); await ans(u, B1, "CCCW"); await ans(u, S1, "CCCCCCCW");
      const r = await go(u, v.version);
      const bio = subj(r, BIO), sci = subj(r, SCI);
      expect(topic(bio, B1A)).toMatchObject({ quota: 4, counted: 4, marks_awarded: 4 });   // the answer at Nucleus belongs to Cell parts, not to Cells
      expect(topic(bio, B1)).toMatchObject({ quota: 4, counted: 4, marks_awarded: 3 });
      expect(bio).toMatchObject({ status: "OFFICIAL", mastery: 87.5, counted_questions: 8 });
      expect(sci).toMatchObject({ status: "OFFICIAL", mastery: 87.5, counted_questions: 8 }); expect(sci.topic_detail).toHaveLength(1);
      expect(r.qmi).toMatchObject({ status: "OFFICIAL", value: 87.5 });
    });

    it("gives every learner the same blueprint whatever they answered", async () => {
      const u = L(); await ans(u, E[3], "CCCC");
      const e = subj(await go(u), ENG);
      expect(Object.fromEntries((e.topic_detail as any[]).map((t) => [t.topic_node_id, [t.quota, t.counted]]))).toEqual({ [E[1]]: [3, 0], [E[2]]: [3, 0], [E[3]]: [2, 2] });
      expect(e).toMatchObject({ required_questions: 8, counted_questions: 2, status: "PROVISIONAL" });
    });

    it("keeps a learner with no evidence in the answer: every subject PROVISIONAL with nothing counted, never a zero", async () => {
      const r = await go(U(50));
      expect(r.evidence).toMatchObject({ rows: 0, in_sample: 0 });
      for (const s of r.subjects) expect(s).toMatchObject({ status: "PROVISIONAL", mastery: null, accuracy_pct: null, counted_questions: 0, coverage_pct: 0, topics_covered: 0 });
      expect(r.qmi).toMatchObject({ status: "PROVISIONAL", value: null });
    });

    it("keeps the evidence of each period apart, and reads all periods when none is given", async () => {
      const u = L(); await ans(u, M[1], "CC"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC", { at: AT2 }); await ans(u, M[4], "CC", { at: AT2 });
      expect(subj(await go(u, main.version, P1), MATH)).toMatchObject({ counted_questions: 4, topics_covered: 2, status: "PROVISIONAL" });
      expect(subj(await go(u, main.version, P2), MATH)).toMatchObject({ counted_questions: 4, topics_covered: 2, status: "PROVISIONAL" });
      expect(subj(await go(u), MATH)).toMatchObject({ counted_questions: 8, status: "OFFICIAL" });
    });
  });

  describe("the QuizBox Mastery Index", () => {
    const go = (u: string, version = main.version) => mp(ADMIN, version, u, null);

    it("is the weighted sum of the subject masteries, official only when every required subject is", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullEng(u, "CCC", "CCC", "WW");   // Mathematics 87.5, English 75
      const r = await go(u);
      expect(subj(r, ENG)).toMatchObject({ status: "OFFICIAL", mastery: 75, counted_questions: 8 });
      expect(r.qmi).toMatchObject({ status: "OFFICIAL", value: 82.5, weights_sum: 100, missing_subjects: [] });   // 0.6 x 87.5 + 0.4 x 75
    });

    it("is PROVISIONAL with the missing subject named when a required subject has no evidence", async () => {
      const u = L(); await fullMath(u);
      const r = await go(u);
      expect(subj(r, MATH)).toMatchObject({ status: "OFFICIAL", mastery: 100 });
      expect(subj(r, ENG)).toMatchObject({ status: "PROVISIONAL", counted_questions: 0, mastery: null });
      expect(r.qmi).toMatchObject({ status: "PROVISIONAL", value: null, missing_subjects: [ENG], completed_at: null });
    });

    it("uses the subject masteries as shown: rounded first, then weighted, then rounded", async () => {
      const v = await policyWith(P({ score_decimals: 0, required_subjects: [{ subject_node_id: MATH, weight: 5 }, { subject_node_id: ENG, weight: 95 }] }));
      const u = L(); await fullMath(u, "WW", "WW", "WW", "WW"); await fullEng(u, "CCC", "CCW", "WW");   // Mathematics 0, English 5 of 8 = 62.5, shown as 63
      const r = await go(u, v.version);
      expect(subj(r, ENG).mastery).toBe(63); expect(subj(r, MATH).mastery).toBe(0);
      expect(subj(r, ENG).accuracy_pct).toBe(63);   // the accuracy is rounded at the policy's decimals too, not at two
      expect(r.qmi.value).toBe(60);   // 0.95 x 63 = 59.85, not 0.95 x 62.5 = 59.375
    });

    it("rounds half away from zero at the number of decimals of the policy", async () => {
      const one = await policyWith(P({ score_decimals: 1 }));
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullEng(u, "CCC", "CCC", "CW");   // 87.5 and 87.5
      expect((await go(u, one.version)).qmi.value).toBe(87.5);
      const zero = await policyWith(P({ score_decimals: 0 }));
      const r = await go(u, zero.version);
      expect(subj(r, MATH).mastery).toBe(88); expect(r.qmi.value).toBe(88);
    });

    it("is never official while the weights do not add to 100, even when every subject is", async () => {
      const policy = await mkPolicy();
      const d = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: MATH, weight: 50 }] }), D(5));
      const r = await mp(ADMIN2, d.version_id, U(1));
      expect(subj(r, MATH).status).toBe("OFFICIAL");
      expect(r.qmi).toMatchObject({ status: "PROVISIONAL", value: null, weights_sum: 50 });
      expect((r.content_problems as any[]).map((p) => p.code)).toContain("WEIGHTS_NOT_100");
    });

    it("has no QMI value for a version that requires no subject yet", async () => {
      const v = await rawVersion({ required_subjects: undefined });
      const r = await mp(ADMIN, v, U(1));
      expect(r.subjects).toEqual([]); expect(r.qmi).toMatchObject({ status: "PROVISIONAL", value: null, missing_subjects: [] });
    });

    it("returns the problems of a version whose shape is wrong, and no figure", async () => {
      const v = await rawVersion({ time_cap_seconds: "fast" });
      const r = await mp(ADMIN, v, U(1));
      expect(codes(r)).toContain("TIME_CAP_RANGE"); expect(r.subjects).toEqual([]); expect(r.qmi).toBeNull(); expect(r.evidence).toBeNull(); expect(r.content_problems).toBeNull();
    });
  });

  describe("time: for the ranking keys of slice L, never part of a score", () => {
    const go = (u: string, version = main.version) => mp(ADMIN, version, u, null);
    const SECS = [[0, 900], [10, 20], [30, 40], [50, 60]];

    it("clamps the stored raw gap to the floor and cap of the policy and gives the total, the mean and the answers it covers", async () => {
      const u = L(); for (let n = 1; n <= 4; n++) await ans(u, M[n], "CC", { secs: SECS[n - 1] });
      const m = subj(await go(u), MATH);
      expect(m.time).toEqual({ timed_answers: 8, total_seconds: 511, mean_seconds: 63.88 });   // 1 + 300 + 10 + 20 + 30 + 40 + 50 + 60
      const tight = await policyWith(P({ time_floor_seconds: 5, time_cap_seconds: 60 }));
      expect(subj(await go(u, tight.version), MATH).time).toEqual({ timed_answers: 8, total_seconds: 275, mean_seconds: 34.38 });   // 5 + 60 + 10 + 20 + 30 + 40 + 50 + 60
    });

    it("leaves out answers with no time (unanswered, challenge answers) and says how many were timed", async () => {
      const u = L(); await ans(u, M[1], "CC", { secs: 10 }); await ans(u, M[2], "CC"); await ans(u, M[3], "CC", { secs: 20 }); await ans(u, M[4], "CU", { secs: 30 });
      const m = subj(await go(u), MATH);
      expect(m.counted_questions).toBe(8); expect(m.time).toEqual({ timed_answers: 5, total_seconds: 90, mean_seconds: 18 });
    });

    it("gives no mean at all when nothing was timed, and the same score as the same answers with times", async () => {
      const a = L(); await fullMath(a, "CC", "CC", "CC", "CW");
      const b = L(); await fullMath(b, "CC", "CC", "CC", "CW", { secs: 200 });
      const ma = subj(await go(a), MATH), mb = subj(await go(b), MATH);
      expect(ma.time).toEqual({ timed_answers: 0, total_seconds: 0, mean_seconds: null });
      expect(mb.time.timed_answers).toBe(8);
      expect(mb.mastery).toBe(ma.mastery); expect(mb.accuracy_pct).toBe(ma.accuracy_pct);
    });

    it("sums the time of the subjects for QMI and dates the completed set by its latest answer, only when the QMI is official", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC", { secs: 10 }); await fullEng(u, "CCC", "CCC", "CC", { secs: 20, at: "2026-03-01T10:00:00Z" });
      const r = await go(u);
      expect(r.qmi.total_seconds).toBe(8 * 10 + 8 * 20);
      expect(new Date(r.qmi.completed_at).toISOString()).toBe("2026-03-01T10:02:00.000Z");   // the third answer of the first English topic
      expect(new Date(subj(r, MATH).completed_at).toISOString()).toBe("2026-02-10T10:01:00.000Z");
      const v = L(); await fullMath(v, "CC", "CC", "CC", "CC", { secs: 10 });
      expect((await go(v)).qmi).toMatchObject({ status: "PROVISIONAL", completed_at: null, total_seconds: 80 });
    });
  });

  describe("the worked fixture of the plan (5A.5): ten topics, a sample of 50, a tie and a provisional learner", () => {
    it("ranks nobody here, but gives X and Y the same score with their own times, and Z a provisional figure with its counts", async () => {
      const big = await policyWith({ sample_cap: 50, level_codes: ["B7"], required_subjects: [{ subject_node_id: BIG, weight: 100 }] });
      const X = U(41), Y = U(42), Z = U(43);
      for (let n = 1; n <= 10; n++) { await ans(X, BIGT(n), n < 10 ? "CCCCW" : "CCCCC", { secs: 38 }); await ans(Y, BIGT(n), n < 10 ? "CCCCW" : "CCCCC", { secs: 31 }); }
      for (let n = 1; n <= 6; n++) await ans(Z, BIGT(n), n < 5 ? "CCCCC" : "CCCCW", { secs: 40 });
      const bpr = await bp(ADMIN, big.version);
      expect(subj(bpr, BIG)).toMatchObject({ topics: 10, base_quota: 5, remainder: 0, required_questions: 50, reachable_questions: 50, can_reach_threshold: true });
      const rx = await mp(ADMIN, big.version, X), ry = await mp(ADMIN, big.version, Y), rz = await mp(ADMIN, big.version, Z);
      for (const [r, secs] of [[rx, 1900], [ry, 1550]] as const) {
        expect(subj(r, BIG)).toMatchObject({ status: "OFFICIAL", mastery: 82, accuracy_pct: 82, counted_questions: 50, required_questions: 50, coverage_pct: 100, marks_awarded: 41, marks_available: 50 });
        expect(subj(r, BIG).time.total_seconds).toBe(secs); expect(r.qmi).toMatchObject({ status: "OFFICIAL", value: 82, total_seconds: secs });
      }
      expect(subj(rx, BIG).time.mean_seconds).toBe(38); expect(subj(ry, BIG).time.mean_seconds).toBe(31);
      const z = subj(rz, BIG);
      expect(z).toMatchObject({ status: "PROVISIONAL", mastery: null, accuracy_pct: 93.33, counted_questions: 30, required_questions: 50, coverage_pct: 60, topics: 10, topics_covered: 6, marks_awarded: 28, marks_available: 30 });
      expect(rz.qmi).toMatchObject({ status: "PROVISIONAL", value: null });
    });
  });

  describe("who may read what", () => {
    it("lets the learner, an administrator and a guardian with consent read a learner's mastery under the policy in force, and nobody else", async () => {
      for (const user of [U(1), ADMIN, GUARDIAN]) {
        const r = await mf(user, U(1), P1, main.code);
        expect(r, user).toMatchObject({ policy_version_id: main.version, version_no: 1, applies_on: TODAY, period_id: P1, learner_user_id: U(1), problems: [] });
        expect(subj(r, MATH)).toMatchObject({ mastery: 87.5, status: "OFFICIAL" });
        expect(r.content_hash).toMatch(/^[0-9a-f]{64}$/);
      }
      for (const user of [U(2), STAFF, MEMBER]) expect(await mf(user, U(1), P1, main.code), user).toBeNull();
      await bad(SUSPENDED, "select public.league_mastery_for($1,$2,$3,null)", [U(1), P1, main.code], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_mastery_for($1,$2,$3,null)", [U(1), P1, main.code], /permission denied/);
    });

    it("gives null for an unknown period or code, and for a date before any version applies, and refuses missing arguments", async () => {
      expect(await mf(ADMIN, U(1), id(1), main.code)).toBeNull();
      expect(await mf(ADMIN, U(1), P1, "no-such-policy")).toBeNull();
      expect(await mf(ADMIN, U(1), P1, main.code, D(-30))).toBeNull();
      for (const args of [[null, P1, main.code], [U(1), null, main.code], [U(1), P1, null]]) await bad(ADMIN, "select public.league_mastery_for($1,$2,$3,null)", args, /LG_ARGUMENT_REQUIRED/);
    });

    it("reads the version in force on the date asked: the same answers under two versions of a policy", async () => {
      const two = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const v2 = await approveV(two.policy, P({ sample_cap: 4, required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), 2);
      const u = L(); await ans(u, M[1], "WC"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const a = await mf(ADMIN, u, P1, two.code), b = await mf(ADMIN, u, P1, two.code, D(2));
      expect(a).toMatchObject({ policy_version_id: two.version, version_no: 1 }); expect(subj(a, MATH)).toMatchObject({ required_questions: 8, mastery: 87.5, counted_questions: 8 });
      expect(b).toMatchObject({ policy_version_id: v2.version_id, version_no: 2 }); expect(subj(b, MATH)).toMatchObject({ required_questions: 4, mastery: 100, counted_questions: 4 });   // the latest answer of each topic
      expect(a.content_hash).not.toBe(b.content_hash);
    });

    it("lets only administrators preview, and refuses a missing version, period or learner", async () => {
      await bad(MEMBER, "select public.league_mastery_preview($1,$2,null)", [main.version, U(1)], /LG_NOT_AUTHORISED/);
      await bad(SUSPENDED, "select public.league_mastery_preview($1,$2,null)", [main.version, U(1)], /LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_mastery_preview($1,$2,null)", [id(1), U(1)], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_mastery_preview($1,$2,$3)", [main.version, U(1), id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_mastery_preview($1,$2,$3)", [main.version, U(1), P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_mastery_preview($1,null,null)", [main.version], /LG_ARGUMENT_REQUIRED/);
    });
  });

  describe("the report: counts only", () => {
    it("counts learners, subjects and QMI for a version of one market, with no learner in it", async () => {
      const other = await policyWith(P(), OTHER_MARKET);
      const [a, b, c, d] = [U(31), U(32), U(33), U(34)];
      await fullMath(a); await fullEng(a);                              // official in both
      await fullMath(b);                                                // Mathematics only
      await ans(c, M[1], "CC"); await ans(c, M[2], "CC"); await ans(c, M[3], "C", { ind: "ASSISTED" });   // half of Mathematics, and an answer that does not count
      await ans(d, M[1], "C", { source: "PRACTICE" });                  // nothing that counts
      const r = await mr(ADMIN, other.version);
      expect(r).toMatchObject({ problems: [], version_id: other.version, learners: 4, learners_with_counted: 3 });
      expect(r.evidence).toEqual({ rows: 30, eligible: 28, not_eligible: 2, in_sample: 28, over_quota: 0, not_in_a_required_topic: 0 });
      const m = (r.subjects as any[]).find((s) => s.subject_node_id === MATH), e = (r.subjects as any[]).find((s) => s.subject_node_id === ENG);
      expect(m).toMatchObject({ title: "Mathematics", weight: 60, topics: 4, required_questions: 8, learners_with_sample: 3, official: 2, provisional: 2 });
      expect(e).toMatchObject({ title: "English", weight: 40, topics: 3, required_questions: 8, learners_with_sample: 1, official: 1, provisional: 3 });
      expect((r.subjects as any[]).map((s) => s.title)).toEqual(["Mathematics", "English"]);
      expect(r.qmi).toEqual({ official: 1, provisional: 3 });
      expect(JSON.stringify(r)).not.toMatch(/00000000-0000-4000-8000-0000000005(31|32|33|34)/);
      expect(await mr(ADMIN, other.version, P_OTHER)).toEqual({ ...r, period_id: P_OTHER });   // the only period there is
      await bad(ADMIN, "select public.league_mastery_report($1,$2)", [other.version, P1], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_mastery_report($1,$2)", [other.version, id(1)], /LG_PERIOD_NOT_FOUND/);
    });

    it("is for administrators only, and returns the problems of a version whose shape is wrong", async () => {
      await bad(MEMBER, "select public.league_mastery_report($1,null)", [main.version], /LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_mastery_report($1,null)", [id(1)], /LG_POLICY_VERSION_NOT_FOUND/);
      const v = await rawVersion({ sample_cap: 0 });
      expect(codes(await mr(ADMIN, v))).toContain("SAMPLE_CAP_RANGE");
    });
  });

  describe("reads write nothing, and the same evidence and policy always give the same answer", () => {
    it("changes no row of any table when every reader is called", async () => {
      const tables = ["quizbox_league.evidence_ledger", "quizbox_league.evidence_status_events", "quizbox_league.question_ttf", "quizbox_league.scoring_policies", "quizbox_league.scoring_policy_versions", "quizbox_league.scoring_policy_events", "public.audit_logs", "public.platform_settings", "public.questions"];
      const snap = async () => Promise.all(tables.map((t) => count(t)));
      const before = await snap();
      await mf(ADMIN, U(1), P1, main.code); await mp(ADMIN, main.version, U(1)); await bp(ADMIN, main.version); await mr(ADMIN, main.version);
      expect(await snap()).toEqual(before);
    });

    it("gives the same answer twice, and the same answer for a learner when other people's evidence changes", async () => {
      const first = await mp(ADMIN, main.version, U(1), P1);
      expect(await mp(ADMIN, main.version, U(1), P1)).toEqual(first);
      const w = L(); await fullMath(w); await fullEng(w);
      await ev(U(5), "ASSIGNMENT", "elsewhere-1", { node: M[1] });
      expect(await mp(ADMIN, main.version, U(1), P1)).toEqual(first);
    });
  });

  // Cases found by mutation testing: each one pins a rule that a changed copy of the migration used to get away with.
  describe("rules pinned after mutation testing", () => {
    let nid = 9950;
    const nodeId = () => { nid += 1; return id(nid); };
    // A subject with its own topics, so the shared fixture is never touched. Returns the subject and the topics, lowest id first.
    const subject = async (types: string[] = ["topic"]) => {
      const s = nodeId(); await q("insert into public.curriculum_nodes values ($1,null,'subject',$2)", [s, `Subject ${nid}`]);
      const t: string[] = [];
      for (const ty of types) { const n = nodeId(); await q("insert into public.curriculum_nodes values ($1,$2,$3,$4)", [n, s, ty, `Topic ${nid}`]); t.push(n); }
      return { s, t };
    };
    const one = (s: string, cap = 8) => rawVersion(P({ sample_cap: cap, required_subjects: [{ subject_node_id: s, weight: 100 }] }));
    // An answer with marks of its own, for a node
    const evm = async (learner: string, ref: string, at: string, awarded: number, available: number, node: string) =>
      q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,$6::numeric,$7::uuid,null,$8::uuid,null,'INDEPENDENT','CONTROLLED')",
        [learner, ref, at, awarded > 0 ? "CORRECT" : "INCORRECT", awarded, available, await newQ(), node]);

    it("reads a node type whatever its case: a topic typed TOPIC is a topic", async () => {
      const { s, t } = await subject(["TOPIC", "Topic"]);
      const b = subj(await bp(ADMIN, await one(s)), s);
      expect(b.topics).toBe(2); expect((b.topic_detail as any[]).map((x) => x.topic_node_id).sort()).toEqual([...t].sort());
    });

    it("counts a question with a blank duplicate group as a family of its own, however blank", async () => {
      const { s, t } = await subject();
      await newQ({ node: t[0], group: "" }); await newQ({ node: t[0], group: "" }); await newQ({ node: t[0], group: "   " }); await newQ({ node: t[0], group: "g" }); await newQ({ node: t[0], group: "g" });
      expect(topic(subj(await bp(ADMIN, await one(s)), s), t[0]).bank_families).toBe(4);   // three blank ones and one pair
    });

    it("counts only approved or validated questions: a draft, a rejected one and one with no status are not available", async () => {
      const { s, t } = await subject();
      await newQ({ node: t[0] }); await newQ({ node: t[0], validation: "draft" }); await newQ({ node: t[0], validation: "rejected" }); await newQ({ node: t[0], validation: null });
      expect(topic(subj(await bp(ADMIN, await one(s)), s), t[0]).bank_families).toBe(1);
    });

    it("counts the questions of a topic wherever they sit below it, a learning indicator included", async () => {
      const { s, t } = await subject();
      const ind = nodeId(); await q("insert into public.curriculum_nodes values ($1,$2,'learning_indicator','Indicator')", [ind, t[0]]);
      await newQ({ node: t[0] }); await newQ({ node: ind }); await newQ({ node: ind });
      expect(topic(subj(await bp(ADMIN, await one(s)), s), t[0]).bank_families).toBe(3);
    });

    it("gives the remainder by the size of the bank, not by the order of the ids: banks of 2, 4 and 5 over a sample of 8 are 2, 3 and 3", async () => {
      const { s, t } = await subject(["topic", "topic", "topic"]);
      await bank(t[0], 2); await bank(t[1], 4); await bank(t[2], 5);
      const b = subj(await bp(ADMIN, await one(s)), s);
      expect([t[0], t[1], t[2]].map((n) => topic(b, n).quota)).toEqual([2, 3, 3]);
    });

    it("keeps the answer with the highest ledger id when answers share the same instant", async () => {
      const { s, t } = await subject(); await bank(t[0], 3);
      const u = L(); const at = "2026-03-01T09:00:00Z";
      await evm(u, "tie-1", at, 1, 4, t[0]); await evm(u, "tie-2", at, 2, 4, t[0]); await evm(u, "tie-3", at, 4, 4, t[0]);
      const marks = (await q<any>("select marks_awarded::int m, id from quizbox_league.evidence_ledger where source_ref like 'tie-%' order by id desc")).map((r) => r.m as number);
      const r = await mp(ADMIN, await one(s, 2), u);   // a sample of 2: the two highest ids
      expect(topic(subj(r, s), t[0]).marks_awarded).toBe(marks[0] + marks[1]);
      expect(r.evidence).toMatchObject({ in_sample: 2, over_quota: 1 });
    });

    it("counts an answer whose time was never measured as an answer without a time, not as the shortest one", async () => {
      const { s, t } = await subject(); await bank(t[0], 2);
      const u = L(); const refs = await ans(u, t[0], "CC");
      await q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds, floor_seconds, cap_seconds) values ($1,$2,'NONE',null,null,1,300)", [await lid(refs[0]), id(1)]);
      await ttf(refs[1], 40);
      const m = subj(await mp(ADMIN, await one(s, 2), u), s);
      expect(m.counted_questions).toBe(2); expect(m.time).toEqual({ timed_answers: 1, total_seconds: 40, mean_seconds: 40 });
    });

    it("is not official, and does not fail, when the counted answers carry no marks at all", async () => {
      const { s, t } = await subject(); await bank(t[0], 1);
      const u = L(); await evm(u, "zero-1", AT1, 0, 0, t[0]);
      const m = subj(await mp(ADMIN, await one(s, 1), u), s);
      expect(m).toMatchObject({ status: "PROVISIONAL", mastery: null, accuracy_pct: null, counted_questions: 1, marks_available: 0 });
    });

    it("leaves a topic with no quota out of everything: its answers add no coverage, no topic, no time and no date", async () => {
      // ten topics and a sample of 8: eight topics get 1 question and two get none (equal banks: the highest ids lose)
      const { s, t } = await subject(Array(10).fill("topic"));
      for (const n of t) await bank(n, 2);
      const b = subj(await bp(ADMIN, await one(s, 8)), s);
      const zero = t.filter((n) => topic(b, n).quota === 0); expect(zero).toHaveLength(2);
      const u = L(); const base = new Date("2026-04-01T09:00:00Z").getTime();
      let i = 0; const refs: string[] = [];
      for (const n of t.filter((x) => !zero.includes(x))) { refs.push(...await ans(u, n, "C", { at: new Date(base + i * 3_600_000).toISOString(), secs: 10 })); i += 1; }
      const last = new Date(base + (i - 1) * 3_600_000).toISOString();
      await ans(u, zero[0], "W", { at: new Date(base + 99 * 3_600_000).toISOString(), secs: 100 });   // later than everything, in a topic with no quota
      const r = await mp(ADMIN, await one(s, 8), u); const m = subj(r, s);
      expect(m).toMatchObject({ status: "OFFICIAL", mastery: 100, counted_questions: 8, topics_covered: 8, marks_awarded: 8, marks_available: 8 });
      expect(m.time).toEqual({ timed_answers: 8, total_seconds: 80, mean_seconds: 10 });
      expect(new Date(m.completed_at).toISOString()).toBe(last);
      expect(r.evidence).toMatchObject({ rows: 9, in_sample: 8, over_quota: 1 });
    });
  });
});
