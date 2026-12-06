import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 (slice L): stored index results, revisions and ranking keys. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I), the subject mastery (J), the indices (K) and this migration are applied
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
const MASTERY = "supabase/migrations/20261205020000_league_subject_mastery.sql";
const INDICES = "supabase/migrations/20261205030000_league_scoring_indices.sql";
const MIGRATION = "supabase/migrations/20261205040000_league_scoring_results.sql";
const CONTRACT = "supabase/migrations/20261206010000_league_ranking_contract.sql";
const PREVIEW = "supabase/migrations/20261206020000_league_eligible_ranking_preview.sql";
const ROLLBACK = "supabase/rollback/league_scoring_results.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY, INDICES];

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
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices", "flags.league_scoring_results"];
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
// A full Mathematics sample (two answers in each of the four topics), `pattern` per topic
const fullMath = async (learner: string, p1 = "CC", p2 = "CC", p3 = "CC", p4 = "CC", o: Parameters<typeof ans>[3] = {}) => { await ans(learner, M[1], p1, o); await ans(learner, M[2], p2, o); await ans(learner, M[3], p3, o); await ans(learner, M[4], p4, o); };
// A full English sample: 3, 3 and 2
const fullEng = async (learner: string, p1 = "CCC", p2 = "CCC", p3 = "CC", o: Parameters<typeof ans>[3] = {}) => { await ans(learner, E[1], p1, o); await ans(learner, E[2], p2, o); await ans(learner, E[3], p3, o); };

// ---------------------------------------------------------------------------------------------------------------------------------- readers

let P1 = "", P2 = "", P_OTHER = "";
let RANK_VERSION = "";
let learner = 0; const RESERVED = new Set([31, 32, 33, 34, 90]);
const L = () => { do { learner += 1; } while (RESERVED.has(learner)); if (learner > 100) throw new Error("out of learners"); return U(learner); };   // a learner of its own for every case

beforeAll(async () => {
  db = await newDb(CHAIN);
  await db.exec(read(MIGRATION));
  await db.exec(read(CONTRACT));
  await db.exec(read(PREVIEW));
  await q("insert into public.account_relationships values ($1,$2,'active',true,'granted',now() - interval '1 day',null)", [GUARDIAN, U(90)]);
  const per = async (market: string, year: string, from: string, to: string) =>
    (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,$2,1,$3,$4) returning id", [market, year, from, to]))[0].id as string;
  P1 = await per(GH, "2025/2026", "2026-01-05", "2026-04-10"); P2 = await per(GH, "2026/2027", "2026-09-01", "2026-12-15"); P_OTHER = await per(OTHER_MARKET, "2025/2026", "2026-01-05", "2026-04-10");
  for (let n = 1; n <= 100; n++) {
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
  await policyWith();
}, 120_000);
afterAll(async () => { await db.close(); });

// ---------------------------------------------------------------------------------------------------------------------------------- readers of slice L
const cmp = (user: string | null, version: string, period: string, o: { baseline?: string | null; learner?: string | null; reason?: string | null } = {}) =>
  call<any>(user, "select public.league_results_compute($1,$2,$3,$4,$5)", [version, period, o.baseline ?? null, o.learner ?? null, o.reason ?? null]);
const rd = (user: string | null, version: string, period: string, o: { learner?: string | null; index?: string | null; baseline?: string | null; history?: boolean } = {}) =>
  call<any[]>(user, "select public.league_results_read($1,$2,$3,$4,$5,$6)", [version, period, o.learner ?? null, o.index ?? null, o.baseline ?? null, o.history ?? false]);
const od = (user: string | null, version: string, period: string, index: string, baseline: string | null = null) => call<any[]>(user, "select public.league_results_order($1,$2,$3,$4)", [version, period, index, baseline]);
const vf = (user: string | null, version: string, period: string, o: { baseline?: string | null; learner?: string | null } = {}) => call<any>(user, "select public.league_results_verify($1,$2,$3,$4)", [version, period, o.baseline ?? null, o.learner ?? null]);
const ix = (user: string | null, version: string, learnerId: string, period: string) => call<any>(user, "select public.league_indices_preview($1,$2,$3)", [version, learnerId, period]);
const rows = async (version: string) => Number((await q<any>("select count(*)::int n from quizbox_league.index_results where policy_version_id = $1", [version]))[0].n);
const AT_LATER = "2026-02-11T10:00:00Z";
// A learner moves to another level on a date: the open enrolment is closed and a new one opens the same day
const moveLevel = async (u: string, on: string, to = "B8") => {
  await q("update quizbox_league.learner_enrolments set valid_to = $2::date, end_reason = 'PROMOTION', ended_by = $3::uuid, ended_at = now() where learner_user_id = $1::uuid and valid_to is null", [u, on, ADMIN]);
  await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1::uuid,$2::uuid,$3::uuid,$4,$5::date,'VERIFIED','ADMIN')", [u, GH, SCHOOL_A, to, on]);
};
const byIndex = (r: any[]) => Object.fromEntries(r.map((x) => [x.index, x]));

describe("slice L: stored index results, revisions and ranking keys", () => {
  let math: { policy: string; version: string; code: string };
  beforeAll(async () => { math = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] })); RANK_VERSION = math.version; });

  describe("installed OFF, with one new private table and nothing else changed", () => {
    it("ships with its flag false and adds exactly one table", async () => {
      const d = await newDb(CHAIN);
      const tables = "select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1";
      const before = (await d.query<any>(tables)).rows.map((r: any) => r.t);
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_results' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      const after = (await d.query<any>(tables)).rows.map((r: any) => r.t);
      expect(after.filter((t: string) => !before.includes(t))).toEqual(["quizbox_league.index_results"]); expect(after.length).toBe(before.length + 1);
      await d.close();
    });

    it("refuses every function with QB_FEATURE_DISABLED while its flag is off, and while any flag it needs is off", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      const calls = [`select public.league_results_compute('${id(1)}','${id(1)}',null,null,null)`, `select public.league_results_read('${id(1)}','${id(1)}',null,null,null,false)`,
        `select public.league_results_order('${id(1)}','${id(1)}','QMI',null)`, `select public.league_results_verify('${id(1)}','${id(1)}',null,null)`];
      for (const off of FLAGS) {
        await d.exec("reset role");
        await d.exec("update public.platform_settings set value = 'false'::jsonb");
        for (const k of FLAGS.filter((x) => x !== off)) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
        await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
        for (const c of calls) await expect(d.query(c), `${off} off: ${c}`).rejects.toThrow(/QB_FEATURE_DISABLED/);
      }
      await d.exec("reset role"); await d.close();
    });

    it("adds objects only: every function that existed before is byte for byte the same, and nine are new", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const d = await newDb(CHAIN); const before = (await d.query<any>(sig)).rows;
      await d.exec(read(MIGRATION));
      const after = (await d.query<any>(sig)).rows;
      for (const b of before) expect(after.find((a: any) => a.s === b.s), b.s).toEqual(b);
      expect(after.length - before.length).toBe(9);
      await d.close();
    });

    it("can be applied twice", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION)); await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_results'")).rows[0].n).toBe(1);
      expect((await d.query<any>("select count(*)::int n from pg_trigger where tgrelid = 'quizbox_league.index_results'::regclass and not tgisinternal")).rows[0].n).toBe(2);
      await d.close();
    });

    it("refuses to install on a database without slice K", async () => {
      const d = await newDb(CHAIN.filter((f) => f !== INDICES));
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261205030000/); await d.close();
    }, 120_000);

    it("can be rolled back: the functions, the table and the flag go, slice K and the evidence stay", async () => {
      const all = "select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core')";
      const d = await newDb(CHAIN); const countBefore = (await d.query<any>(all)).rows[0].n;
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect((await d.query<any>(all)).rows[0].n).toBe(countBefore);
      expect((await d.query<any>("select to_regclass('quizbox_league.index_results') t")).rows[0].t).toBeNull();
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_results'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select to_regprocedure('quizbox_league.index_doc(jsonb,uuid,uuid,uuid,text)') t")).rows[0].t).not.toBeNull();
      expect((await d.query<any>("select to_regclass('quizbox_league.evidence_ledger') t")).rows[0].t).toBe("quizbox_league.evidence_ledger");
      await d.exec(read(MIGRATION)); await d.close();
    });

    it("lets no browser role run a private function or touch the table, and lets only signed-in users run the four functions", async () => {
      for (const fn of ["results_guard()", "results_truncate_guard()", "require_results_on()", "require_results_admin()", "results_scope(uuid,uuid,uuid)"]) {
        for (const role of ["anon", "authenticated", "public"]) expect((await q<any>(`select has_function_privilege('${role}', 'quizbox_league.${fn}', 'execute') ok`))[0].ok, `${role} ${fn}`).toBe(false);
      }
      for (const fn of ["league_results_compute(uuid,uuid,uuid,uuid,text)", "league_results_read(uuid,uuid,uuid,text,uuid,boolean)", "league_results_order(uuid,uuid,text,uuid)", "league_results_verify(uuid,uuid,uuid,uuid)"]) {
        expect((await q<any>(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(true);
        expect((await q<any>(`select has_function_privilege('anon', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(false);
      }
      for (const role of ["anon", "authenticated"]) for (const priv of ["select", "insert", "update", "delete"]) expect((await q<any>(`select has_table_privilege('${role}', 'quizbox_league.index_results', '${priv}') ok`))[0].ok, `${role} ${priv}`).toBe(false);
      expect((await q<any>("select relrowsecurity r from pg_class where oid = 'quizbox_league.index_results'::regclass"))[0].r).toBe(true);
    });
  });

  describe("storing a result", () => {
    it("stores the four indices of a learner with the version, its hash, the figure, the ranking keys and a hash of the inputs", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW", { secs: 20 });
      const r = await cmp(ADMIN, math.version, P1, { learner: u });
      expect(r).toMatchObject({ version_id: math.version, period_id: P1, baseline_period_id: null, learners: 1, inserted: 4, unchanged: 0, not_stored: 0, inserted_by_index: { QMI: 1, QPI: 1, QCI: 1, QCOI: 1 } });
      expect(r.content_hash).toMatch(/^[0-9a-f]{64}$/);
      const stored = byIndex(await rd(ADMIN, math.version, P1, { learner: u }));
      expect(Object.keys(stored).sort()).toEqual(["QCI", "QCOI", "QMI", "QPI"]);
      expect(stored.QMI).toMatchObject({ learner_user_id: u, period_id: P1, baseline_period_id: null, revision_no: 1, status: "OFFICIAL", value: 87.5, total_seconds: 160, policy_version_id: math.version, content_hash: r.content_hash, reason: null });
      expect(new Date(stored.QMI.completed_at).toISOString()).toBe("2026-02-10T10:01:00.000Z");
      expect(stored.QMI.input_fingerprint).toMatch(/^[0-9a-f]{32}$/);
      expect(stored.QMI.document).toMatchObject({ index: "QMI", status: "OFFICIAL", value: 87.5 });
      expect(stored.QPI).toMatchObject({ status: "PROVISIONAL", value: null, total_seconds: 0 }); expect(stored.QCI).toMatchObject({ status: "PROVISIONAL", value: null });
      expect(stored.QCOI).toMatchObject({ status: "OFFICIAL", value: 100, total_seconds: null, completed_at: null });
      const row = (await q<any>("select computed_by, computed_at from quizbox_league.index_results where id = $1", [stored.QMI.id]))[0];
      expect(row.computed_by).toBe(ADMIN); expect(row.computed_at).not.toBeNull();
    });

    it("stores exactly what the live indices of slice K say", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CW", "WW", { secs: 12 }); await ans(u, M[1], "W", { source: "PRACTICE" });
      await cmp(ADMIN, math.version, P1, { learner: u });
      const live = (await ix(ADMIN, math.version, u, P1)).indices, stored = byIndex(await rd(ADMIN, math.version, P1, { learner: u }));
      for (const k of ["QMI", "QPI", "QCI", "QCOI"]) expect(stored[k], k).toMatchObject({ status: live[k].status, value: live[k].value, total_seconds: live[k].total_seconds });
      expect(stored.QMI.document).toEqual(live.QMI);
    });

    it("stores nothing new when the same period is worked out again with the same inputs", async () => {
      const u = L(); await fullMath(u); const first = await cmp(ADMIN, math.version, P1, { learner: u });
      const before = await rows(math.version);
      expect(await cmp(ADMIN, math.version, P1, { learner: u })).toMatchObject({ inserted: 0, unchanged: 4, inserted_by_index: {} });
      expect(await cmp(ADMIN2, math.version, P1, { learner: u, reason: "a reason nobody needs" })).toMatchObject({ inserted: 0, unchanged: 4 });
      expect(await rows(math.version)).toBe(before); expect(first.inserted).toBe(4);
      expect((await rd(ADMIN, math.version, P1, { learner: u, history: true })).every((x) => x.revision_no === 1)).toBe(true);
    });

    it("stores a revision only of the index whose inputs changed: a practice answer changes QPI and leaves QMI, QCI and QCOI alone", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u });
      await ans(u, M[1], "W", { source: "PRACTICE" });    // a practice answer: QPI changes, QMI and QCI do not
      await expect(cmp(ADMIN, math.version, P1, { learner: u })).rejects.toThrow(/LG_REASON_REQUIRED/);
      const r = await cmp(ADMIN, math.version, P1, { learner: u, reason: "practice answer added" });
      expect(r).toMatchObject({ inserted: 1, unchanged: 3, inserted_by_index: { QPI: 1 } });
    });

    it("stores a new revision, with its reason, when the evidence changes, and never touches the first one", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC", { secs: 10 }); await cmp(ADMIN, math.version, P1, { learner: u });
      await ans(u, M[4], "WW", { secs: 10, at: AT_LATER });   // the two latest answers of one topic are now wrong
      const before = await rows(math.version);
      for (const reason of [undefined, null, "", "   "]) await expect(cmp(ADMIN, math.version, P1, { learner: u, reason }), String(reason)).rejects.toThrow(/LG_REASON_REQUIRED/);
      expect(await rows(math.version)).toBe(before);   // refused as a whole: nothing was half stored
      const r = await cmp(ADMIN, math.version, P1, { learner: u, reason: "  a late answer was added  " });
      expect(r).toMatchObject({ inserted: 2, unchanged: 2, inserted_by_index: { QMI: 1, QCOI: 1 } });
      expect(r.inserted_by_index.QCOI).toBe(1);
      const hist = (await rd(ADMIN, math.version, P1, { learner: u, index: "QMI", history: true }));
      expect(hist.map((x) => [x.revision_no, x.value, x.reason])).toEqual([[1, 100, null], [2, 75, "a late answer was added"]]);
      expect((await rd(ADMIN, math.version, P1, { learner: u, index: "QMI" })).map((x) => x.revision_no)).toEqual([2]);
      expect(hist[0].input_fingerprint).not.toBe(hist[1].input_fingerprint);
      expect(await cmp(ADMIN, math.version, P1, { learner: u })).toMatchObject({ inserted: 0, unchanged: 4 });
    });

    it("stores a new revision when the curriculum changes under the same answers", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u });
      const before = (await rd(ADMIN, math.version, P1, { learner: u, index: "QMI" }))[0];
      await q("update public.curriculum_nodes set parent_id = $1 where id = $2", [ENG, M[4]]);   // Data moves from Mathematics to English: the same answers, a different blueprint
      try {
        await expect(cmp(ADMIN, math.version, P1, { learner: u })).rejects.toThrow(/LG_REASON_REQUIRED/);
        const r = await cmp(ADMIN, math.version, P1, { learner: u, reason: "curriculum corrected" });
        expect(r.inserted).toBeGreaterThanOrEqual(1);
        expect((await rd(ADMIN, math.version, P1, { learner: u, index: "QMI" }))[0].revision_no).toBe(before.revision_no + 1);
      } finally { await q("update public.curriculum_nodes set parent_id = $1 where id = $2", [MATH, M[4]]); }
    });

    it("keeps the results of one version apart from another version of the same policy", async () => {
      const pol = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const v2 = (await approveV(pol.policy, P({ sample_cap: 4, required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), 2)).version_id as string;
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW");
      await cmp(ADMIN, pol.version, P1, { learner: u }); const r2 = await cmp(ADMIN, v2, P1, { learner: u });
      expect(r2).toMatchObject({ inserted: 4 });   // a first revision of its own: no reason needed
      const a = byIndex(await rd(ADMIN, pol.version, P1, { learner: u })), b = byIndex(await rd(ADMIN, v2, P1, { learner: u }));
      expect(a.QMI).toMatchObject({ revision_no: 1, value: 87.5, policy_version_id: pol.version }); expect(b.QMI).toMatchObject({ revision_no: 1, value: 75, policy_version_id: v2 });
      expect(a.QMI.content_hash).not.toBe(b.QMI.content_hash);
    });

    it("works out every learner with evidence in the period of the market, and no learner of another market", async () => {
      const other = await policyWith(P(), OTHER_MARKET);
      const [a, b, c, d] = [U(31), U(32), U(33), U(34)];
      await fullMath(a); await fullEng(a); await fullMath(b); await ans(c, M[1], "CC"); await ans(d, M[1], "C", { source: "PRACTICE" });
      const r = await cmp(ADMIN, other.version, P_OTHER);
      expect(r).toMatchObject({ learners: 4, inserted: 16, unchanged: 0, not_stored: 0 });
      expect((await rd(ADMIN, other.version, P_OTHER)).length).toBe(16);
      expect(await cmp(ADMIN, other.version, P_OTHER)).toMatchObject({ learners: 4, inserted: 0, unchanged: 16 });
      const qmi = byIndex(await rd(ADMIN, other.version, P_OTHER, { learner: a })).QMI;
      expect(qmi).toMatchObject({ status: "OFFICIAL", value: 100 });
      expect(await cmp(ADMIN, other.version, P_OTHER, { learner: U(35) })).toMatchObject({ learners: 1, inserted: 4 });   // a named learner needs no evidence: the figures say so
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,$3,null)", [other.version, P_OTHER, id(999999)], /foreign key/);   // a learner that does not exist is refused by the table
    });

    it("stores nothing, and says so, for a period with no evidence at all", async () => {
      const v = await policyWith(P(), OTHER_MARKET);
      const per = (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2030/2031',1,'2030-09-01','2030-12-15') returning id", [OTHER_MARKET]))[0].id as string;
      expect(await cmp(ADMIN, v.version, per)).toMatchObject({ learners: 0, inserted: 0, unchanged: 0, not_stored: 0, inserted_by_index: {} });
      expect(await rd(ADMIN, v.version, per)).toEqual([]);
    });

    it("writes an audit entry with counts only and no learner", async () => {
      const u = L(); await fullMath(u); const before = Number((await q<any>("select count(*)::int n from public.audit_logs where action = 'league_results_compute'"))[0].n);
      await cmp(ADMIN, math.version, P1, { learner: u });
      const logs = await q<any>("select actor_user_id, entity_type, entity_id, details from public.audit_logs where action = 'league_results_compute' order by created_at desc, id limit 1");
      expect(Number((await q<any>("select count(*)::int n from public.audit_logs where action = 'league_results_compute'"))[0].n)).toBe(before + 1);
      expect(logs[0]).toMatchObject({ actor_user_id: ADMIN, entity_type: "scoring_policy_version", entity_id: math.version });
      expect(logs[0].details).toMatchObject({ period_id: P1, baseline_period_id: null, inserted: 4, unchanged: 0, not_stored: 0 });
    });

    it("refuses a version that is not approved, a version or period that does not exist, and a period of another market", async () => {
      const policy = await mkPolicy(); const d = await draft(ADMIN, policy, P(), D(5));
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [d.version_id, P1], /LG_POLICY_NOT_APPROVED/);
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [id(1), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [math.version, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [math.version, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_results_compute($1,$2,$3,null,null)", [math.version, P2, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_compute($1,$2,$3,null,null)", [math.version, P2, P_OTHER], /LG_PERIOD_MARKET/);
    });
  });

  describe("growth stored beside the indices", () => {
    it("stores QGI for a baseline and a period, only when it has a figure, and keeps it apart from the four indices of the period", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      await cmp(ADMIN, math.version, P2, { learner: u });
      const r = await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 });
      expect(r).toMatchObject({ baseline_period_id: P1, learners: 1, inserted: 1, not_stored: 0, inserted_by_index: { QGI: 1 } });
      const g = (await rd(ADMIN, math.version, P2, { learner: u, baseline: P1 }));
      expect(g).toHaveLength(1);
      expect(g[0]).toMatchObject({ index: "QGI", status: "OFFICIAL", value: 12.5, period_id: P2, baseline_period_id: P1, revision_no: 1, total_seconds: null, completed_at: null });
      expect(g[0].document).toMatchObject({ status: "OFFICIAL", unit: "percentage points", baseline: { value: 87.5 }, current: { value: 100 } });
      expect((await rd(ADMIN, math.version, P2, { learner: u })).map((x) => x.index).sort()).toEqual(["QCI", "QCOI", "QMI", "QPI"]);
      expect(await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 })).toMatchObject({ inserted: 0, unchanged: 1 });
    });

    it("does not store a refused or provisional growth, and counts it", async () => {
      const moved = L(); await fullMath(moved); await moveLevel(moved, "2026-06-01"); await fullMath(moved, "CC", "CC", "CC", "CC", { at: AT2 });
      const partial = L(); await fullMath(partial); await ans(partial, M[1], "CC", { at: AT2 });
      const nobase = L(); await fullMath(nobase, "CC", "CC", "CC", "CC", { at: AT2 });
      const before = await rows(math.version);
      for (const u of [moved, partial, nobase]) expect(await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 }), u).toMatchObject({ inserted: 0, unchanged: 0, not_stored: 1 });
      expect(await cmp(ADMIN, math.version, P1, { learner: moved, baseline: P1 })).toMatchObject({ inserted: 0, not_stored: 1 });   // the same period
      expect(await cmp(ADMIN, math.version, P1, { learner: moved, baseline: P2 })).toMatchObject({ inserted: 0, not_stored: 1 });   // a baseline that is not first
      expect(await rows(math.version)).toBe(before);
    });

    it("stores a revision of the growth when the evidence of either period changes", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullMath(u, "CC", "CC", "CC", "CW", { at: AT2 }); await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 });
      await ans(u, M[4], "CC", { at: "2026-10-06T10:00:00Z" });
      await expect(cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 })).rejects.toThrow(/LG_REASON_REQUIRED/);
      await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1, reason: "a correction in the current period" });
      expect((await rd(ADMIN, math.version, P2, { learner: u, baseline: P1, history: true })).map((x) => [x.revision_no, x.value])).toEqual([[1, 0], [2, 12.5]]);
    });
  });

  describe("a result is evidence: it is never changed or deleted", () => {
    const one = async () => { const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u }); return u; };

    it("refuses every update, delete and truncate, even from the owner of the database", async () => {
      const u = await one();
      await expect(q("update quizbox_league.index_results set value = 1 where learner_user_id = $1", [u])).rejects.toThrow(/LG_RESULT_IMMUTABLE/);
      await expect(q("update quizbox_league.index_results set reason = 'x' where learner_user_id = $1", [u])).rejects.toThrow(/LG_RESULT_IMMUTABLE/);
      await expect(q("delete from quizbox_league.index_results where learner_user_id = $1", [u])).rejects.toThrow(/LG_RESULT_IMMUTABLE/);
      await expect(q("truncate quizbox_league.index_results")).rejects.toThrow(/LG_RESULT_IMMUTABLE/);
      expect((await rd(ADMIN, math.version, P1, { learner: u })).length).toBe(4);
    });

    it("lets the results go only with the learner's account", async () => {
      const u = await one(); const left = async () => Number((await q<any>("select count(*)::int n from quizbox_league.index_results where learner_user_id = $1", [u]))[0].n);
      expect(await left()).toBe(4);
      await q("delete from public.profiles where id = $1", [u]);
      expect(await left()).toBe(0);
    });

    it("holds the rules in the table itself: no growth without a baseline, a figure for an official result, a reason for a revision, one row per revision", async () => {
      const u = await one(); const row = (await q<any>("select * from quizbox_league.index_results where learner_user_id = $1 and index_code = 'QMI'", [u]))[0];
      const ins = (over: Record<string, unknown>) => {
        const r = { ...row, id: undefined, ...over }; const cols = Object.keys(r).filter((k) => r[k] !== undefined);
        return q(`insert into quizbox_league.index_results(${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`, cols.map((c) => (r[c] !== null && typeof r[c] === "object" && !(r[c] instanceof Date) ? JSON.stringify(r[c]) : r[c])));
      };
      await expect(ins({ revision_no: 1 }), "same revision").rejects.toThrow(/duplicate key|index_results_revision/);
      await expect(ins({ revision_no: 2 }), "revision without a reason").rejects.toThrow(/check/);
      await expect(ins({ revision_no: 1, reason: "x", period_id: P2 }), "first revision with a reason").rejects.toThrow(/check/);
      await expect(ins({ index_code: "QXI", period_id: P2 }), "unknown index").rejects.toThrow(/check/);
      await expect(ins({ index_code: "QGI", period_id: P2 }), "growth without a baseline").rejects.toThrow(/check/);
      await expect(ins({ baseline_period_id: P1, period_id: P2 }), "a baseline on QMI").rejects.toThrow(/check/);
      await expect(ins({ index_code: "QGI", baseline_period_id: P1, period_id: P2, status: "PROVISIONAL", value: null }), "provisional growth").rejects.toThrow(/check/);
      await expect(ins({ status: "OFFICIAL", value: null, period_id: P2 }), "official without a figure").rejects.toThrow(/check/);
      await expect(ins({ status: "FINAL", period_id: P2 }), "unknown status").rejects.toThrow(/check/);
      await expect(ins({ revision_no: 0, reason: "x", period_id: P2 }), "revision zero").rejects.toThrow(/check/);
      await ins({ index_code: "QGI", baseline_period_id: P1, period_id: P2, status: "OFFICIAL", value: 1 });
      await ins({ index_code: "QGI", baseline_period_id: P_OTHER, period_id: P2, status: "OFFICIAL", value: 2 });   // a second baseline of the same growth is a different result
      await expect(ins({ index_code: "QGI", baseline_period_id: P1, period_id: P2, status: "OFFICIAL", value: 3 }), "the same growth twice").rejects.toThrow(/duplicate key|index_results_revision/);
      await expect(ins({ total_seconds: -1, period_id: P2 }), "negative time").rejects.toThrow(/check/);
      await expect(ins({ revision_no: 2, reason: "  ", period_id: P2 }), "blank reason").rejects.toThrow(/check/);
      await expect(ins({ policy_version_id: id(1), period_id: P2 }), "unknown version").rejects.toThrow(/foreign key/);
    });
  });

  describe("the ranking keys: value, then total counted time, then the date the counted set was completed", () => {
    // Everyone answers the same eight questions: a full Mathematics sample of 2 answers in each of 4 topics.
    const mk = async (pattern: [string, string, string, string], secs: number | number[], at = AT1) => { const u = L(); await fullMath(u, ...pattern, { secs, at }); await cmp(ADMIN, math.version, P1, { learner: u }); return u; };
    let A: string, B: string, C: string, D2: string, E1: string;
    beforeAll(async () => {
      const pol = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] })); math = pol;   // a fresh version: no earlier learner is in this ranking
      A = await mk(["CC", "CC", "CC", "CC"], 30);               // 100 in 240 s
      B = await mk(["CC", "CC", "CC", "CC"], 20);               // 100 in 160 s
      C = await mk(["CC", "CC", "CC", "CC"], 20, AT_LATER);     // the same as B, a day later
      D2 = await mk(["CC", "CC", "CC", "CC"], 20);              // exactly the same as B
      E1 = await mk(["CC", "CC", "CC", "CW"], 5);               // 87.5 in 40 s
    });

    it("orders by value, higher first, then time, lower first, then the earlier completion; equal keys share a rank", async () => {
      const o = await od(ADMIN, math.version, P1, "QMI");
      expect(o.map((x) => [x.rank, x.learner_user_id, x.value, x.total_seconds, x.shared])).toEqual([
        [1, B, 100, 160, true], [1, D2, 100, 160, true], [3, C, 100, 160, false], [4, A, 100, 240, false], [5, E1, 87.5, 40, false]]);
      expect(new Date(o[0].completed_at).getTime()).toBeLessThan(new Date(o[2].completed_at).getTime());
      expect(new Date(o[0].completed_at).toISOString()).toBe(new Date(o[1].completed_at).toISOString());
      expect(o.every((x) => x.revision_no === 1)).toBe(true);
    });

    it("leaves a provisional result out of the order, and an index with no official result gives an empty order", async () => {
      const part = L(); await ans(part, M[1], "CC"); await ans(part, M[2], "CC"); await cmp(ADMIN, math.version, P1, { learner: part });
      const o = await od(ADMIN, math.version, P1, "QMI");
      expect(o.map((x) => x.learner_user_id)).not.toContain(part); expect(o).toHaveLength(5);
      expect(await od(ADMIN, math.version, P1, "QPI")).toEqual([]); expect(await od(ADMIN, math.version, P1, "QCI")).toEqual([]);
      expect(await od(ADMIN, math.version, P2, "QMI")).toEqual([]);
    });

    it("has no time for QCOI, so equal coverage is a shared rank whatever the time and date", async () => {
      const o = await od(ADMIN, math.version, P1, "QCOI");
      const top = o.filter((x) => x.value === 100);
      expect(top.map((x) => x.learner_user_id).sort()).toEqual([A, B, C, D2, E1].sort()); expect(top.every((x) => x.rank === 1 && x.shared && x.total_seconds === null && x.completed_at === null)).toBe(true);
      expect(o.find((x) => x.value === 50)).toMatchObject({ rank: 6, shared: false });
    });

    it("ranks growth by value alone, from the stored growth of a baseline and a period", async () => {
      const g = async (first: string, second: string) => { const u = L(); await fullMath(u, ...(first.split(",") as [string, string, string, string])); await fullMath(u, ...(second.split(",") as [string, string, string, string]), { at: AT2 }); await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 }); return u; };
      const up = await g("CC,CC,CC,CW", "CC,CC,CC,CC"), same = await g("CC,CC,CC,CC", "CC,CC,CC,CC"), same2 = await g("CC,CC,CC,CW", "CC,CC,CC,CW");
      const o = await od(ADMIN, math.version, P2, "QGI", P1);
      expect(o.map((x) => [x.rank, x.learner_user_id, x.value, x.shared])).toEqual([[1, up, 12.5, false], [2, same, 0, true], [2, same2, 0, true]]);
      expect(o.every((x) => x.total_seconds === null && x.completed_at === null)).toBe(true);
      expect(await od(ADMIN, math.version, P2, "QGI")).toEqual([]);   // growth is a result of a baseline and a period, not of the period alone
    });

    it("uses only the latest revision of each learner: a corrected learner moves, the old figure no longer ranks", async () => {
      await ans(E1, M[4], "CC", { secs: 5, at: AT_LATER });      // the two latest answers of the last topic are right now: 87.5 becomes 100 in 40 s
      await cmp(ADMIN, math.version, P1, { learner: E1, reason: "an answer was added after the first run" });
      const o = await od(ADMIN, math.version, P1, "QMI");
      expect(o.map((x) => [x.rank, x.learner_user_id, x.value, x.revision_no])).toEqual([[1, E1, 100, 2], [2, B, 100, 1], [2, D2, 100, 1], [4, C, 100, 1], [5, A, 100, 1]]);
      expect(o).toHaveLength(5);
    });

    it("refuses an unknown index, a missing version or period, and a period of another market", async () => {
      await bad(ADMIN, "select public.league_results_order($1,$2,$3,null)", [math.version, P1, "QXI"], /LG_INDEX_UNKNOWN/);
      await bad(ADMIN, "select public.league_results_order($1,$2,null,null)", [math.version, P1], /LG_INDEX_UNKNOWN/);
      await bad(ADMIN, "select public.league_results_order($1,$2,'QMI',null)", [id(1), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_order($1,$2,'QMI',null)", [math.version, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_order($1,$2,'QMI',null)", [math.version, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_results_order($1,$2,'QGI',$3)", [math.version, P2, P_OTHER], /LG_PERIOD_MARKET/);
    });
  });

  describe("reading stored results", () => {
    it("filters by learner and index, and gives every revision oldest first only when asked", async () => {
      const a = L(), b = L(); await fullMath(a); await fullMath(b); await cmp(ADMIN, math.version, P1, { learner: a }); await cmp(ADMIN, math.version, P1, { learner: b });
      expect((await rd(ADMIN, math.version, P1, { learner: a })).map((x) => x.learner_user_id)).toEqual([a, a, a, a]);
      expect((await rd(ADMIN, math.version, P1, { learner: a, index: "QPI" })).map((x) => x.index)).toEqual(["QPI"]);
      expect((await rd(ADMIN, math.version, P1, { index: "QMI" })).map((x) => x.learner_user_id)).toEqual(expect.arrayContaining([a, b]));
      await ans(a, M[1], "WW", { at: AT_LATER }); await cmp(ADMIN, math.version, P1, { learner: a, reason: "late answers" });
      const hist = await rd(ADMIN, math.version, P1, { learner: a, index: "QMI", history: true });
      expect(hist.map((x) => x.revision_no)).toEqual([1, 2]);
      expect((await rd(ADMIN, math.version, P1, { learner: a, index: "QMI" })).map((x) => x.revision_no)).toEqual([2]);
      expect(await rd(ADMIN, math.version, P2, { learner: a })).toEqual([]);
      expect(await rd(ADMIN, math.version, P1, { learner: id(1) })).toEqual([]);
    });
  });

  describe("verify: the reprocessing test", () => {
    it("recomputes the latest result of every learner and says whether it still comes out exactly the same", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW", { secs: 9 }); await cmp(ADMIN, math.version, P1, { learner: u });
      expect(await vf(ADMIN, math.version, P1, { learner: u })).toEqual({ version_id: math.version, period_id: P1, baseline_period_id: null, checked: 4, same: 4, differ: 0, differing: [] });
      const all = await vf(ADMIN, math.version, P1); expect(all.differ).toBe(0); expect(all.checked).toBeGreaterThanOrEqual(4); expect(all.same).toBe(all.checked);
    });

    it("finds a result whose inputs have changed since, without writing anything, and is clean again after a new revision", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC"); await cmp(ADMIN, math.version, P1, { learner: u });
      await ans(u, M[1], "WW", { at: AT_LATER });
      const before = await rows(math.version);
      const r = await vf(ADMIN, math.version, P1, { learner: u });
      expect(await rows(math.version)).toBe(before);
      expect(r).toMatchObject({ checked: 4, same: 2, differ: 2 });
      expect(r.differing.map((x: any) => x.index).sort()).toEqual(["QCOI", "QMI"]);
      expect(r.differing.find((x: any) => x.index === "QMI")).toMatchObject({ learner_user_id: u, revision_no: 1, value_same: false, inputs_same: false });
      expect(r.differing.find((x: any) => x.index === "QCOI")).toMatchObject({ value_same: true, inputs_same: false });
      await cmp(ADMIN, math.version, P1, { learner: u, reason: "recomputed after verify" });
      expect(await vf(ADMIN, math.version, P1, { learner: u })).toMatchObject({ checked: 4, same: 4, differ: 0 });
    });

    it("finds a stored figure that was altered behind the table's back, and verifies growth against its baseline", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 }); await cmp(ADMIN, math.version, P2, { learner: u }); await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 });
      expect(await vf(ADMIN, math.version, P2, { learner: u, baseline: P1 })).toMatchObject({ baseline_period_id: P1, checked: 1, same: 1, differ: 0 });
      await q("alter table quizbox_league.index_results disable trigger index_results_guard");
      try {
        await q("update quizbox_league.index_results set value = 99 where learner_user_id = $1 and index_code = 'QGI'", [u]);
        await q("update quizbox_league.index_results set value = 1 where learner_user_id = $1 and index_code = 'QMI'", [u]);
      } finally { await q("alter table quizbox_league.index_results enable trigger index_results_guard"); }
      const g = await vf(ADMIN, math.version, P2, { learner: u, baseline: P1 });
      expect(g).toMatchObject({ checked: 1, same: 0, differ: 1 }); expect(g.differing[0]).toMatchObject({ index: "QGI", value_same: false, inputs_same: true });
      expect(await vf(ADMIN, math.version, P2, { learner: u })).toMatchObject({ checked: 4, differ: 1 });
    });

    it("finds a result stored under a different content hash of its policy", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u });
      await q("alter table quizbox_league.index_results disable trigger index_results_guard");
      try { await q("update quizbox_league.index_results set content_hash = repeat('0', 64) where learner_user_id = $1 and index_code = 'QPI'", [u]); } finally { await q("alter table quizbox_league.index_results enable trigger index_results_guard"); }
      expect(await vf(ADMIN, math.version, P1, { learner: u })).toMatchObject({ checked: 4, same: 3, differ: 1 });
    });

    it("lists at most fifty differences and counts them all", async () => {
      const pol = await policyWith(P(), OTHER_MARKET);
      for (let n = 1; n <= 14; n++) { const w = id(70000 + n); await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [w, OTHER_MARKET]); await cmp(ADMIN, pol.version, P_OTHER, { learner: w }); }
      await q("alter table quizbox_league.index_results disable trigger index_results_guard");
      try { await q("update quizbox_league.index_results set input_fingerprint = 'x' where policy_version_id = $1", [pol.version]); } finally { await q("alter table quizbox_league.index_results enable trigger index_results_guard"); }
      const r = await vf(ADMIN, pol.version, P_OTHER);
      expect(r).toMatchObject({ checked: 56, differ: 56, same: 0 }); expect(r.differing).toHaveLength(50);
    });

    it("refuses a missing version or period, and a period of another market", async () => {
      await bad(ADMIN, "select public.league_results_verify($1,$2,null,null)", [id(1), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_verify($1,$2,null,null)", [math.version, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_results_verify($1,$2,null,null)", [math.version, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_results_verify($1,$2,$3,null)", [math.version, P2, P_OTHER], /LG_PERIOD_MARKET/);
    });
  });

  describe("who may use it: administrators only, and nothing here reaches a learner", () => {
    it("refuses everyone who is not an active administrator, signed in or not", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u });
      for (const user of [u, MEMBER, STAFF, GUARDIAN, SUSPENDED]) {
        await bad(user, "select public.league_results_compute($1,$2,null,null,null)", [math.version, P1], /LG_NOT_AUTHORISED/);
        await bad(user, "select public.league_results_read($1,$2,null,null,null,false)", [math.version, P1], /LG_NOT_AUTHORISED/);
        await bad(user, "select public.league_results_order($1,$2,'QMI',null)", [math.version, P1], /LG_NOT_AUTHORISED/);
        await bad(user, "select public.league_results_verify($1,$2,null,null)", [math.version, P1], /LG_NOT_AUTHORISED/);
      }
      await bad(null, "select public.league_results_read($1,$2,null,null,null,false)", [math.version, P1], /permission denied/);
      await bad(u, "select * from quizbox_league.index_results", [], /permission denied/);
      expect((await rd(ADMIN2, math.version, P1, { learner: u })).length).toBe(4);
    });

    it("lets a second administrator store a revision, and records who did", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u }); await ans(u, M[1], "WW", { at: AT_LATER });
      await cmp(ADMIN2, math.version, P1, { learner: u, reason: "second administrator" });
      const by = await q<any>("select revision_no, computed_by from quizbox_league.index_results where learner_user_id = $1 and index_code = 'QMI' order by revision_no", [u]);
      expect(by.map((x) => [x.revision_no, x.computed_by])).toEqual([[1, ADMIN], [2, ADMIN2]]);
    });
  });

  describe("the same evidence and policy always give the same stored result", () => {
    it("gives the same figures and fingerprints for a learner when other people's evidence changes", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CW", "WW", { secs: 17 }); await fullEng(u, "CCC", "WWW", "CC", { source: "SPONSOR" });
      await cmp(ADMIN, math.version, P1, { learner: u });
      const keys = async () => (await rd(ADMIN, math.version, P1, { learner: u })).map((x) => [x.index, x.value, x.total_seconds, x.input_fingerprint]);
      const a = await keys();
      const w = L(); await fullMath(w); await cmp(ADMIN, math.version, P1, { learner: w }); await ans(w, E[1], "CCC", { source: "CHALLENGE" });
      expect(await cmp(ADMIN, math.version, P1, { learner: u })).toMatchObject({ inserted: 0, unchanged: 4 }); expect(await keys()).toEqual(a);
    });

    it("changes no ledger, status, policy or question row when results are worked out, read, ordered or verified", async () => {
      const tables = ["quizbox_league.evidence_ledger", "quizbox_league.evidence_status_events", "quizbox_league.question_ttf", "quizbox_league.scoring_policies", "quizbox_league.scoring_policy_versions", "quizbox_league.scoring_policy_events", "public.platform_settings", "public.questions", "quizbox_league.learner_enrolments"];
      const snap = async () => Promise.all(tables.map((t) => count(t)));
      const u = L(); await fullMath(u); const before = await snap();
      await cmp(ADMIN, math.version, P1, { learner: u }); await rd(ADMIN, math.version, P1, { learner: u }); await od(ADMIN, math.version, P1, "QMI"); await vf(ADMIN, math.version, P1, { learner: u });
      expect(await snap()).toEqual(before);
    });

    it("does not change any stored result when a read, an order or a verify is called", async () => {
      const u = L(); await fullMath(u); await cmp(ADMIN, math.version, P1, { learner: u });
      const snap = async () => (await q<any>("select md5(string_agg(id::text || revision_no::text || coalesce(value::text, '') || input_fingerprint, '|' order by id)) h, count(*)::int n from quizbox_league.index_results"))[0];
      const before = await snap();
      await rd(ADMIN, math.version, P1, { history: true }); await od(ADMIN, math.version, P1, "QMI"); await vf(ADMIN, math.version, P1);
      expect(await snap()).toEqual(before);
    });
  });

  // Cases found by mutation testing: each one pins a rule that a changed copy of the migration used to get away with.
  describe("rules pinned after mutation testing", () => {
    const forceApproved = async (params: Record<string, unknown>) => {
      const v = await rawVersion(params);
      await q("update quizbox_league.scoring_policy_versions set status = 'APPROVED', decided_by = $2::uuid, decided_at = now(), content_hash = repeat('a', 64), effective_from = $3::date where id = $1::uuid", [v, ADMIN2, D(-30)]);
      return v;
    };
    const tamper = async (sql: string, params: unknown[]) => {
      await q("alter table quizbox_league.index_results disable trigger index_results_guard");
      try { await q(sql, params); } finally { await q("alter table quizbox_league.index_results enable trigger index_results_guard"); }
    };

    it("refuses to work out a version whose parameters are wrong in shape, even when it is approved, and stores nothing", async () => {
      const v = await forceApproved({ time_cap_seconds: "fast" });
      await expect(cmp(ADMIN, v, P1)).rejects.toThrow(/LG_POLICY_INVALID/);
      expect(await rows(v)).toBe(0);
    });

    it("ignores a reason given with the first result of an index, and stores none with it", async () => {
      const u = L(); await fullMath(u);
      expect(await cmp(ADMIN, math.version, P1, { learner: u, reason: "my first note" })).toMatchObject({ inserted: 4 });
      for (const x of await rd(ADMIN, math.version, P1, { learner: u })) expect(x.reason, x.index).toBeNull();
    });

    it("keeps the growth of one period against two baselines as two separate results, each with its own first revision", async () => {
      const early = (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2025/2026',2,'2025-10-01','2025-12-20') returning id", [GH]))[0].id as string;
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW", { at: "2025-11-10T10:00:00Z" }); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT1 }); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      expect(await cmp(ADMIN, math.version, P2, { learner: u, baseline: early })).toMatchObject({ inserted: 1, inserted_by_index: { QGI: 1 } });
      expect(await cmp(ADMIN, math.version, P2, { learner: u, baseline: P1 })).toMatchObject({ inserted: 1, inserted_by_index: { QGI: 1 } });   // no reason is needed: it is the first result against this baseline
      expect((await rd(ADMIN, math.version, P2, { learner: u, baseline: early })).map((x) => [x.revision_no, x.value])).toEqual([[1, 12.5]]);
      expect((await rd(ADMIN, math.version, P2, { learner: u, baseline: P1 })).map((x) => [x.revision_no, x.value])).toEqual([[1, 0]]);
    });

    it("reads the latest revision of each index on its own, not the latest of the learner", async () => {
      const a = L(); await fullMath(a); await cmp(ADMIN, math.version, P1, { learner: a });
      await ans(a, M[1], "WW", { at: AT_LATER }); await cmp(ADMIN, math.version, P1, { learner: a, reason: "late answers" });
      const latest = await rd(ADMIN, math.version, P1, { learner: a });
      expect(latest.map((x) => `${x.index}:${x.revision_no}`).sort()).toEqual(["QCI:1", "QCOI:2", "QMI:2", "QPI:1"].sort());
    });

    it("refuses to read a version or period that does not exist, or a period of another market", async () => {
      await expect(rd(ADMIN, id(9991), P1)).rejects.toThrow(/LG_POLICY_VERSION_NOT_FOUND/);
      await expect(rd(ADMIN, math.version, id(9991))).rejects.toThrow(/LG_PERIOD_NOT_FOUND/);
      await expect(rd(ADMIN, math.version, P_OTHER)).rejects.toThrow(/LG_PERIOD_MARKET/);
      await expect(rd(ADMIN, math.version, P2, { baseline: id(9991) })).rejects.toThrow(/LG_PERIOD_NOT_FOUND/);
      await expect(rd(ADMIN, math.version, P2, { baseline: P_OTHER })).rejects.toThrow(/LG_PERIOD_MARKET/);
    });

    it("counts an answer with no stored time as zero seconds, so on equal value a learner with no times ranks before a timed one (a known limit, R-35)", async () => {
      const pol = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const untimed = L(); await fullMath(untimed); const timed = L(); await fullMath(timed, "CC", "CC", "CC", "CC", { secs: 10 });
      await cmp(ADMIN, pol.version, P1, { learner: untimed }); await cmp(ADMIN, pol.version, P1, { learner: timed });
      expect((await od(ADMIN, pol.version, P1, "QMI")).map((x) => [x.rank, x.learner_user_id, x.total_seconds])).toEqual([[1, untimed, 0], [2, timed, 80]]);
    });

    it("finds a changed status, a changed time and a changed completion date in a stored result, one at a time", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC", { secs: 9 }); await cmp(ADMIN, math.version, P1, { learner: u });
      const where = "learner_user_id = $1 and index_code = 'QMI'";
      for (const [what, set, undo] of [
        ["status", "status = 'PROVISIONAL'", "status = 'OFFICIAL'"],
        ["time", "total_seconds = total_seconds + 1", "total_seconds = total_seconds - 1"],
        ["completion date", "completed_at = completed_at + interval '1 day'", "completed_at = completed_at - interval '1 day'"],
      ]) {
        expect(await vf(ADMIN, math.version, P1, { learner: u }), what).toMatchObject({ checked: 4, differ: 0 });
        await tamper(`update quizbox_league.index_results set ${set} where ${where}`, [u]);
        const r = await vf(ADMIN, math.version, P1, { learner: u });
        expect(r, what).toMatchObject({ checked: 4, same: 3, differ: 1 }); expect(r.differing[0], what).toMatchObject({ index: "QMI", inputs_same: true });
        await tamper(`update quizbox_league.index_results set ${undo} where ${where}`, [u]);
      }
    });

    it("keeps the table and every function closed to anon, whatever the default privileges of the project grant", async () => {
      const d = new PGlite();
      await d.exec(base); await d.exec("create schema if not exists quizbox_league; alter default privileges in schema public grant execute on functions to anon, authenticated; alter default privileges in schema quizbox_league grant execute on functions to anon, authenticated; alter default privileges in schema quizbox_league grant all on tables to anon, authenticated;");
      await d.exec(sources);
      for (const f of CHAIN) await d.exec(read(f));
      await d.exec(read(INDICES)); await d.exec(read(MIGRATION));
      const pub = ["public.league_results_compute(uuid,uuid,uuid,uuid,text)", "public.league_results_read(uuid,uuid,uuid,text,uuid,boolean)", "public.league_results_order(uuid,uuid,text,uuid)", "public.league_results_verify(uuid,uuid,uuid,uuid)"];
      for (const fn of pub) expect((await d.query<any>(`select has_function_privilege('anon', '${fn}', 'execute') a, has_function_privilege('authenticated', '${fn}', 'execute') b`)).rows[0], fn).toEqual({ a: false, b: true });
      const priv = ["quizbox_league.results_guard()", "quizbox_league.results_truncate_guard()", "quizbox_league.require_results_on()", "quizbox_league.require_results_admin()", "quizbox_league.results_scope(uuid,uuid,uuid)"];
      for (const fn of priv) expect((await d.query<any>(`select has_function_privilege('anon', '${fn}', 'execute') a, has_function_privilege('authenticated', '${fn}', 'execute') b`)).rows[0], fn).toEqual({ a: false, b: false });
      for (const role of ["anon", "authenticated"]) expect((await d.query<any>(`select has_table_privilege('${role}', 'quizbox_league.index_results', 'select') s, has_table_privilege('${role}', 'quizbox_league.index_results', 'insert') i`)).rows[0], role).toEqual({ s: false, i: false });
      await d.close();
    });
  });
});

describe("Phase 05 slice R: ranking contract and tie semantics", () => {
  it("fails closed while the contract flag is off", async () => {
    await bad(ADMIN, "select public.league_results_ranking_contract($1,$2,'QMI',null)", [RANK_VERSION, P1], /QB_FEATURE_DISABLED/);
  });

  it("returns an explicit, non-public ranking contract without recomputing results", async () => {
    await flag("flags.league_ranking_contract", true);
    const before = await rows(RANK_VERSION);
    const contract = await call<any>(ADMIN, "select public.league_results_ranking_contract($1,$2,'QMI',null)", [RANK_VERSION, P1]);
    expect(contract).toMatchObject({ contract_version: "phase05-r1", index: "QMI", score_precision_decimals: 2, time_tiebreak: "ADMIN_PREVIEW_ONLY", accommodation_guard: "REFUSED_UNTIL_OD13", publication: "NOT_PUBLISHED" });
    expect(contract.order).toEqual(["VALUE_DESC", "TOTAL_COUNTED_SECONDS_ASC", "COMPLETED_AT_ASC"]);
    expect(contract.ties).toEqual({ rank: "SHARED", next_rank: "ROW_COUNT_AFTER_TIE" });
    expect(await rows(RANK_VERSION)).toBe(before);
    await flag("flags.league_ranking_contract", false);
  });
});

describe("Phase 05 slice S: eligible individual ranking preview", () => {
  it("fails closed while the preview flag is off", async () => {
    await bad(ADMIN, "select public.league_results_eligible_preview($1,$2,'QMI','B7',50)", [RANK_VERSION, P1], /QB_FEATURE_DISABLED/);
  });

  it("returns only official stored results for verified enrolments, bounded and non-public", async () => {
    await cmp(ADMIN, RANK_VERSION, P1, { reason: "Phase 05 preview fixture" });
    await flag("flags.league_ranking_contract", true);
    await flag("flags.league_eligible_ranking_preview", true);
    const report = await call<any>(ADMIN, "select public.league_results_eligible_preview($1,$2,'QMI','B7',2)", [RANK_VERSION, P1]);
    expect(report).toMatchObject({ policy_version_id: RANK_VERSION, period_id: P1, index: "QMI", level_code: "B7", display_identity: "ADMIN_ONLY_ID", publication: "NOT_PUBLISHED" });
    expect(report.eligible_count).toBeGreaterThanOrEqual(report.rows.length);
    expect(report.rows.length).toBeLessThanOrEqual(2);
    expect(report.rows.every((row: any) => row.rank >= 1 && row.value !== null)).toBe(true);
    await flag("flags.league_eligible_ranking_preview", false);
    await flag("flags.league_ranking_contract", false);
  });
});
