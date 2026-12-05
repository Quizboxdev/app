import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { DEFAULT_PARAMETERS } from "../league/methodology";

// Academic League, Phase 03 (slice M): the administrator's scoring dry run, counts only. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I), the subject mastery (J), the indices (K) and this migration are applied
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
const RESULTS = "supabase/migrations/20261205040000_league_scoring_results.sql";
const MIGRATION = "supabase/migrations/20261205050000_league_scoring_review.sql";
const ROLLBACK = "supabase/rollback/league_scoring_review.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY, INDICES, RESULTS];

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
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices", "flags.league_scoring_results", "flags.league_scoring_review"];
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

// ---------------------------------------------------------------------------------------------------------------------------------- readers

let P1 = "", P2 = "", P_OTHER = "";
let learner = 0; const RESERVED = new Set([31, 32, 33, 34, 90]);
const L = () => { do { learner += 1; } while (RESERVED.has(learner)); if (learner > 100) throw new Error("out of learners"); return U(learner); };   // a learner of its own for every case

beforeAll(async () => {
  db = await newDb(CHAIN);
  await db.exec(read(MIGRATION));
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
// A learner moves to another level on a date: the open enrolment is closed and a new one opens the same day
const moveLevel = async (u: string, on: string, to = "B8") => {
  await q("update quizbox_league.learner_enrolments set valid_to = $2::date, end_reason = 'PROMOTION', ended_by = $3::uuid, ended_at = now() where learner_user_id = $1::uuid and valid_to is null", [u, on, ADMIN]);
  await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1::uuid,$2::uuid,$3::uuid,$4,$5::date,'VERIFIED','ADMIN')", [u, GH, SCHOOL_A, to, on]);
};

// ---------------------------------------------------------------------------------------------------------------------------------- slice M
const dr = (user: string | null, version: string, period: string, o: { baseline?: string | null; limit?: number | null } = {}) =>
  call<any>(user, "select public.league_scoring_dry_run($1,$2,$3,$4)", [version, period, o.baseline ?? null, o.limit ?? null]);
const snapshot = async () => ({ audit: await count("public.audit_logs"), results: await count("quizbox_league.index_results"), ledger: await count("quizbox_league.evidence_ledger"), settings: await count("public.platform_settings"), ttf: await count("quizbox_league.question_ttf") });
// The change of one counter of one index between two dry runs (the ledger is shared by the cases, so each case measures what it added)
const n = (r: any, index: string, key: string) => Number(r.indices[index]?.[key] ?? 0);
const dn = (a: any, b: any, index: string, key: string) => n(b, index, key) - n(a, index, key);
const mapN = (r: any, index: string, key: string, k: string) => Number(r.indices[index]?.[key]?.[k] ?? 0);

describe("slice M: the administrator's scoring dry run, counts only", () => {
  let math: { policy: string; version: string; code: string };
  beforeAll(async () => { math = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] })); });

  describe("installed OFF, with no table and nothing else changed", () => {
    it("ships with its flag false and adds no table", async () => {
      const d = await newDb(CHAIN);
      const tables = "select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1";
      const before = (await d.query<any>(tables)).rows.map((r: any) => r.t);
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_review' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      expect((await d.query<any>(tables)).rows.map((r: any) => r.t)).toEqual(before);
      await d.close();
    });

    it("refuses with QB_FEATURE_DISABLED while its flag is off, and while any flag it needs is off", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION));
      for (const off of FLAGS) {
        await d.exec("reset role");
        await d.exec("update public.platform_settings set value = 'false'::jsonb");
        for (const k of FLAGS.filter((x) => x !== off)) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
        await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
        await expect(d.query(`select public.league_scoring_dry_run('${id(1)}','${id(1)}',null,null)`), off).rejects.toThrow(/QB_FEATURE_DISABLED/);
      }
      await d.exec("reset role"); await d.close();
    });

    it("adds objects only: every function that existed before is byte for byte the same, and two are new", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const d = await newDb(CHAIN); const before = (await d.query<any>(sig)).rows;
      await d.exec(read(MIGRATION));
      const after = (await d.query<any>(sig)).rows;
      for (const b of before) expect(after.find((a: any) => a.s === b.s), b.s).toEqual(b);
      expect(after.length - before.length).toBe(2);
      await d.close();
    });

    it("can be applied twice", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MIGRATION)); await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_review'")).rows[0].n).toBe(1);
      await d.close();
    });

    it("refuses to install on a database without slice L", async () => {
      const d = await newDb(CHAIN.filter((f) => f !== RESULTS));
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261205040000/); await d.close();
    }, 120_000);

    it("can be rolled back: the function and the flag go, slice L and its table stay", async () => {
      const all = "select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core')";
      const d = await newDb(CHAIN); const countBefore = (await d.query<any>(all)).rows[0].n;
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect((await d.query<any>(all)).rows[0].n).toBe(countBefore);
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_review'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select to_regclass('quizbox_league.index_results') t")).rows[0].t).toBe("quizbox_league.index_results");
      await d.exec(read(MIGRATION)); await d.close();
    });

    it("lets no browser role run the private guard, and lets only signed-in users run the dry run", async () => {
      for (const role of ["anon", "authenticated", "public"]) expect((await q<any>(`select has_function_privilege('${role}', 'quizbox_league.require_review_admin()', 'execute') ok`))[0].ok, role).toBe(false);
      expect((await q<any>("select has_function_privilege('authenticated', 'public.league_scoring_dry_run(uuid,uuid,uuid,integer)', 'execute') ok"))[0].ok).toBe(true);
      expect((await q<any>("select has_function_privilege('anon', 'public.league_scoring_dry_run(uuid,uuid,uuid,integer)', 'execute') ok"))[0].ok).toBe(false);
    });

    it("is declared STABLE, so the database itself refuses it any write", async () => {
      expect((await q<any>("select provolatile v from pg_proc where oid = 'public.league_scoring_dry_run(uuid,uuid,uuid,integer)'::regprocedure"))[0].v).toBe("s");
    });
  });

  describe("the plain-words methodology page", () => {
    it("is written from the same defaults the database fills in for a setting a policy leaves out", async () => {
      expect((await q<any>("select quizbox_league.policy_defaults() d"))[0].d).toEqual(DEFAULT_PARAMETERS);
    });
  });

  describe("access and arguments", () => {
    it("is for administrators only", async () => {
      for (const u of [STAFF, GUARDIAN, MEMBER, SUSPENDED]) await bad(u, "select public.league_scoring_dry_run($1,$2,null,null)", [math.version, P1], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_scoring_dry_run($1,$2,null,null)", [math.version, P1], /permission denied/);
      expect((await dr(ADMIN, math.version, P1)).writes_nothing).toBe(true);
    });

    it("refuses an unknown version or period, a period of another market, and a limit below one", async () => {
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,null,null)", [id(999), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,null,null)", [math.version, id(999)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,$3,null)", [math.version, P1, id(999)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,null,null)", [math.version, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,$3,null)", [math.version, P2, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,null,0)", [math.version, P1], /LG_ARGUMENT_INVALID/);
      await bad(ADMIN, "select public.league_scoring_dry_run($1,$2,null,-3)", [math.version, P1], /LG_ARGUMENT_INVALID/);
    });

    it("says what is wrong with parameters of the wrong shape and does no counting", async () => {
      const v = await rawVersion({ sample_cap: 0 });
      const r = await dr(ADMIN, v, P1);
      expect(r.problems.map((x: any) => x.code)).toEqual(["SAMPLE_CAP_RANGE"]); expect(r.indices).toBeUndefined(); expect(r.version_status).toBe("DRAFT"); expect(r.writes_nothing).toBe(true);
    });
  });

  describe("what it counts", () => {
    it("on a period with no evidence reports zero learners and still shows the blueprint", async () => {
      const r = await dr(ADMIN, math.version, P2);
      expect(r.learners_total).toBe(0); expect(r.learners_checked).toBe(0); expect(r.sampled).toBe(false); expect(r.indices).toEqual({});
      expect(r.would_store).toEqual({ available: true, new: 0, revised: 0, unchanged: 0, not_stored: 0, needs_reason: false });
      expect(r.blueprint).toHaveLength(1); expect(r.blueprint[0]).toMatchObject({ title: "Mathematics", weight: 100, topics: 4, required_questions: 8, reachable_questions: 8, can_reach_threshold: true });
      expect(r.version_id).toBe(math.version); expect(r.version_status).toBe("APPROVED"); expect(r.content_hash).toMatch(/^[0-9a-f]{32,}$/); expect(r.period_id).toBe(P2);
    });

    it("counts official and provisional learners per index, what holds them back, and the evidence that counted", async () => {
      const before = await dr(ADMIN, math.version, P1);
      const a = L(), b = L(), c = L(), d = L();
      await fullMath(a); await fullMath(b);                       // two complete samples
      await ans(c, M[1], "CC");                                   // one topic only: provisional, Mathematics is missing
      await ans(d, M[1], "C", { ind: "ASSISTED" });               // evidence that is not eligible for QMI
      const after = await dr(ADMIN, math.version, P1);
      expect(Object.keys(after.indices).sort()).toEqual(["QCI", "QCOI", "QMI", "QPI"]);
      expect(after.learners_total - before.learners_total).toBe(4); expect(after.learners_checked).toBe(after.learners_total);
      for (const i of ["QMI", "QPI", "QCI", "QCOI"]) expect(dn(before, after, i, "learners"), i).toBe(4);
      expect(dn(before, after, "QMI", "official")).toBe(2); expect(dn(before, after, "QMI", "provisional")).toBe(2); expect(dn(before, after, "QMI", "refused")).toBe(0);
      expect(mapN(after, "QMI", "missing_subject_counts", MATH) - mapN(before, "QMI", "missing_subject_counts", MATH)).toBe(2);
      expect(dn(before, after, "QMI", "counted_answers")).toBe(18); expect(dn(before, after, "QMI", "eligible_rows")).toBe(18); expect(dn(before, after, "QMI", "not_eligible_rows")).toBe(1);
      expect(dn(before, after, "QCOI", "official")).toBe(4);   // coverage has a figure for everyone (zero when nothing counted); only a blueprint that cannot be filled holds it back
    });

    it("keeps the practice and competition streams apart", async () => {
      const before = await dr(ADMIN, math.version, P1);
      const p = L(), s = L();
      await fullMath(p, "CC", "CC", "CC", "CC", { source: "PRACTICE" }); await fullMath(s, "CC", "CC", "CC", "CC", { source: "CHALLENGE" });
      const after = await dr(ADMIN, math.version, P1);
      expect(dn(before, after, "QPI", "official")).toBe(1); expect(dn(before, after, "QPI", "counted_answers")).toBe(8);
      expect(dn(before, after, "QCI", "official")).toBe(1); expect(dn(before, after, "QCI", "counted_answers")).toBe(8);
      expect(dn(before, after, "QMI", "official")).toBe(0); expect(dn(before, after, "QMI", "counted_answers")).toBe(0);
    });

    it("discloses the counted answers that have no stored time, because they count as zero seconds (R-35)", async () => {
      const before = await dr(ADMIN, math.version, P1);
      const timed = L(), untimed = L(), mixed = L();
      await fullMath(timed, "CC", "CC", "CC", "CC", { secs: 10 }); await fullMath(untimed);
      await ans(mixed, M[1], "CC", { secs: 10 }); await ans(mixed, M[2], "CC");
      const after = await dr(ADMIN, math.version, P1);
      expect(dn(before, after, "QMI", "counted_answers")).toBe(8 + 8 + 4);
      expect(dn(before, after, "QMI", "untimed_answers")).toBe(8 + 2);
      expect(dn(before, after, "QMI", "learners_with_untimed_answers")).toBe(2);
      expect(dn(before, after, "QPI", "untimed_answers")).toBe(0);
      expect(after.indices.QCOI.untimed_answers).toBeUndefined(); expect(after.indices.QCOI.learners_with_untimed_answers).toBeUndefined(); expect(after.indices.QCOI.missing_subject_counts).toBeUndefined();
    });

    it("tries a draft version, and says that storing would be refused for it", async () => {
      const policy = await mkPolicy(); const d = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), D(5));
      const r = await dr(ADMIN, d.version_id, P1);
      expect(r.version_status).toBe("DRAFT"); expect(r.would_store).toEqual({ available: false, reason: "VERSION_NOT_APPROVED" }); expect(r.indices.QMI.learners).toBeGreaterThan(0);
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [d.version_id, P1], /LG_POLICY_NOT_APPROVED/);
    });

    it("shows whether the bank can fill the blueprint, and what the content check still finds", async () => {
      const v = await rawVersion({ required_subjects: [{ subject_node_id: SCI, weight: 50 }] });   // 50 is a content problem (the weights must add up to 100), not a shape problem
      const r = await dr(ADMIN, v, P1);
      expect(r.blueprint).toHaveLength(1); expect(r.blueprint[0].title).toBe("Science"); expect(r.blueprint[0].reachable_questions).toBe(0); expect(r.blueprint[0].can_reach_threshold).toBe(false);
      expect(r.blueprint[0].required_questions).toBeGreaterThan(0); expect(Array.isArray(r.content_problems)).toBe(true);
      const found = (await q<any>("select quizbox_league.policy_content_check(quizbox_league.policy_defaults() || (select parameters from quizbox_league.scoring_policy_versions where id = $1::uuid)) -> 'problems' p", [v]))[0].p;
      expect(r.content_problems.length).toBeGreaterThan(0); expect(r.content_problems).toEqual(found);
    });
  });

  describe("what it predicts is what storing does", () => {
    it("predicts the new, unchanged and revised results of the stored-results call, and the need for a reason", async () => {
      const w = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const first = await dr(ADMIN, w.version, P1);
      expect(first.would_store.new).toBe(first.learners_total * 4); expect(first.would_store).toMatchObject({ available: true, revised: 0, unchanged: 0, not_stored: 0, needs_reason: false });
      const stored = await cmp(ADMIN, w.version, P1);
      expect(stored.inserted).toBe(first.would_store.new); expect(stored.learners).toBe(first.learners_total);
      const again = await dr(ADMIN, w.version, P1);
      expect(again.would_store).toEqual({ available: true, new: 0, revised: 0, unchanged: first.would_store.new, not_stored: 0, needs_reason: false });
      expect((await cmp(ADMIN, w.version, P1)).inserted).toBe(0);
      // one learner gives another answer: every index of that learner that reads it changes, so a reason is needed
      const u = L(); await fullMath(u);
      const changed = await dr(ADMIN, w.version, P1);
      expect(changed.would_store.new).toBe(4); expect(changed.would_store.revised).toBe(0); expect(changed.would_store.needs_reason).toBe(false);
      await cmp(ADMIN, w.version, P1);
      await ans(u, M[1], "CC", { at: "2026-03-01T10:00:00Z" });
      const revised = await dr(ADMIN, w.version, P1);
      expect(revised.would_store.revised).toBeGreaterThan(0); expect(revised.would_store.needs_reason).toBe(true);
      expect(revised.would_store.new + revised.would_store.revised + revised.would_store.unchanged + revised.would_store.not_stored).toBe(revised.learners_total * 4);
      await bad(ADMIN, "select public.league_results_compute($1,$2,null,null,null)", [w.version, P1], /LG_REASON_REQUIRED/);
      const done = await cmp(ADMIN, w.version, P1, { reason: "another answer arrived" });
      expect(done.inserted).toBe(revised.would_store.revised + revised.would_store.new); expect(done.unchanged).toBe(revised.would_store.unchanged);
    });

    it("predicts growth: only an official QGI is stored, and says why the others are not", async () => {
      const g = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const before = await dr(ADMIN, g.version, P2, { baseline: P1 });
      const official = L(), noBaseline = L(), moved = L();
      await fullMath(official); await fullMath(official, "CC", "CC", "CC", "CC", { at: AT2 });
      await fullMath(noBaseline, "CC", "CC", "CC", "CC", { at: AT2 });
      await fullMath(moved); await moveLevel(moved, "2026-06-01"); await fullMath(moved, "CC", "CC", "CC", "CC", { at: AT2 });
      const r = await dr(ADMIN, g.version, P2, { baseline: P1 });
      expect(Object.keys(r.indices)).toEqual(["QGI"]); expect(r.indices.QGI.learners).toBe(3 + n(before, "QGI", "learners"));
      expect(r.indices.QGI.official).toBe(1); expect(r.indices.QGI.provisional).toBe(1); expect(r.indices.QGI.refused).toBe(1);
      expect(r.indices.QGI.reason_counts).toEqual({ BASELINE_NOT_OFFICIAL: 1, LEVEL_NOT_COMPARABLE: 1 });
      for (const k of ["counted_answers", "untimed_answers", "learners_with_untimed_answers", "missing_subject_counts", "eligible_rows"]) expect(r.indices.QGI[k], k).toBeUndefined();
      expect(r.would_store).toEqual({ available: true, new: 1, revised: 0, unchanged: 0, not_stored: 2, needs_reason: false });
      const stored = await cmp(ADMIN, g.version, P2, { baseline: P1 });
      expect(stored.inserted).toBe(1); expect(stored.not_stored).toBe(2);
      expect((await dr(ADMIN, g.version, P2, { baseline: P1 })).would_store).toEqual({ available: true, new: 0, revised: 0, unchanged: 1, not_stored: 2, needs_reason: false });
    });

    it("counts the refusals of a growth that must not be made", async () => {
      const same = await dr(ADMIN, math.version, P2, { baseline: P2 });
      expect(same.indices.QGI.refused).toBe(same.learners_total); expect(same.indices.QGI.reason_counts).toEqual({ SAME_PERIOD: same.learners_total });
      const back = await dr(ADMIN, math.version, P1, { baseline: P2 });
      expect(back.indices.QGI.refused).toBe(back.learners_total); expect(back.indices.QGI.reason_counts).toEqual({ BASELINE_NOT_FIRST: back.learners_total });
    });
  });

  describe("counts only, nothing written, the same every time", () => {
    it("returns no learner and no figure of any learner", async () => {
      const r = await dr(ADMIN, math.version, P1); const text = JSON.stringify(r);
      const learners = (await q<any>("select distinct learner_user_id id from quizbox_league.evidence_ledger")).map((x) => x.id as string);
      expect(learners.length).toBeGreaterThan(5);
      for (const id of learners) expect(text.includes(id), id).toBe(false);
      for (const key of ["learner_user_id", "total_seconds", "completed_at", "\"value\""]) expect(text.includes(key), key).toBe(false);
    });

    it("writes nothing at all: no result, no audit row, no ledger row, no setting", async () => {
      const before = await snapshot();
      await dr(ADMIN, math.version, P1); await dr(ADMIN, math.version, P2, { baseline: P1 }); await dr(ADMIN, math.version, P1, { limit: 2 });
      expect(await snapshot()).toEqual(before);
    });

    it("gives the same answer every time, and a bounded look takes the same sample every time", async () => {
      expect(await dr(ADMIN, math.version, P1)).toEqual(await dr(ADMIN, math.version, P1));
      expect(await dr(ADMIN, math.version, P1, { limit: 3 })).toEqual(await dr(ADMIN, math.version, P1, { limit: 3 }));
    });

    it("looks at a fixed sample when asked, and says so", async () => {
      const all = await dr(ADMIN, math.version, P1); const some = await dr(ADMIN, math.version, P1, { limit: 2 });
      expect(some.learners_total).toBe(all.learners_total); expect(some.learners_checked).toBe(2); expect(some.sampled).toBe(true); expect(some.indices.QMI.learners).toBe(2);
      const big = await dr(ADMIN, math.version, P1, { limit: all.learners_total }); expect(big.sampled).toBe(false); expect(big.learners_checked).toBe(all.learners_total); expect(big).toEqual(all);
      const bigger = await dr(ADMIN, math.version, P1, { limit: all.learners_total + 50 }); expect(bigger.sampled).toBe(false); expect(bigger.learners_checked).toBe(all.learners_total);
      // the sample is the two learners that come first by the hash of their id: their own figures add up to what the limited call says
      const picks = (await q<any>("select learner_user_id id from (select distinct learner_user_id from quizbox_league.evidence_ledger where market_id = $1 and period_id = $2) x order by md5(learner_user_id::text), learner_user_id limit 2", [GH, P1])).map((x) => x.id as string);
      let official = 0, counted = 0;
      for (const l of picks) {
        const doc = (await q<any>("select quizbox_league.index_doc(quizbox_league.policy_defaults() || (select parameters from quizbox_league.scoring_policy_versions where id = $1::uuid), $2::uuid, $3::uuid, $4::uuid, 'QMI') d", [math.version, GH, P1, l]))[0].d;
        if (doc.status === "OFFICIAL") official += 1;
        counted += doc.subjects.reduce((s: number, x: any) => s + x.counted_questions, 0);
      }
      expect(some.indices.QMI.official).toBe(official); expect(some.indices.QMI.counted_answers).toBe(counted);
    });
  });

  describe("pins found by mutation testing", () => {
    it("says what the answer is made of: the version number, the baseline, and counts that do not mix the streams or the indices", async () => {
      const before = await dr(ADMIN, math.version, P1);
      const f = L(), g = L(), h = L();
      await fullMath(f); await ans(g, M[1], "C"); await ans(h, M[2], "C");
      const after = await dr(ADMIN, math.version, P1);
      expect(after.version_no).toBe(1); expect(after.baseline_period_id).toBeNull();
      expect(dn(before, after, "QMI", "official")).toBe(1); expect(dn(before, after, "QMI", "provisional")).toBe(2);
      expect(after.indices.QMI.reason_counts).toBeUndefined(); expect(after.indices.QPI.reason_counts).toBeUndefined();
      expect((await dr(ADMIN, math.version, P2, { baseline: P1 })).baseline_period_id).toBe(P1);
    });

    it("lists the subjects of the blueprint by weight, the heaviest first", async () => {
      const w = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 40 }, { subject_node_id: ENG, weight: 60 }] }));
      expect((await dr(ADMIN, w.version, P1)).blueprint.map((b: any) => b.title)).toEqual(["English", "Mathematics"]);
    });

    it("runs with an empty search path", async () => {
      const cfg = (await q<any>("select proconfig::text c from pg_proc where proname = 'league_scoring_dry_run'"))[0].c as string;
      expect(cfg).toMatch(/search_path/);
    });

    it("compares with the last stored result of the same version, index, learner, period and baseline, and with the newest revision", async () => {
      const w = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const other = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const P0 = (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2025/2026',2,'2025-09-01','2025-12-20') returning id", [GH]))[0].id as string;
      const a = L();
      await fullMath(a, "CC", "CC", "CC", "CC", { at: "2025-10-01T10:00:00Z" }); await fullMath(a); await fullMath(a, "CC", "CC", "CC", "CC", { at: AT2 });
      await cmp(ADMIN, w.version, P2); await cmp(ADMIN, w.version, P1); await cmp(ADMIN, w.version, P0); await cmp(ADMIN, w.version, P2, { baseline: P1 });
      // what another version stored does not count
      const o = await dr(ADMIN, other.version, P1);
      expect(o.would_store).toMatchObject({ unchanged: 0, revised: 0 }); expect(o.would_store.new).toBe(o.learners_total * 4);
      // what another period stored does not count
      for (const p of [P0, P1, P2]) {
        const r = await dr(ADMIN, w.version, p);
        expect(r.would_store, p).toMatchObject({ new: 0, revised: 0, not_stored: 0 }); expect(r.would_store.unchanged, p).toBe(r.learners_total * 4);
      }
      // what another baseline stored does not count
      const g = await dr(ADMIN, w.version, P2, { baseline: P0 });
      expect(g.would_store).toMatchObject({ new: 1, revised: 0, unchanged: 0 });
      const g1 = await dr(ADMIN, w.version, P2, { baseline: P1 });
      expect(g1.would_store.revised).toBe(0); expect(g1.would_store.unchanged).toBeGreaterThanOrEqual(1);
      // the newest revision is the one compared with, not the first
      await ans(a, M[1], "CC", { at: "2026-03-01T10:00:00Z" });
      await cmp(ADMIN, w.version, P1, { reason: "another answer" });
      const r2 = await dr(ADMIN, w.version, P1);
      expect(r2.would_store).toMatchObject({ new: 0, revised: 0, not_stored: 0 }); expect(r2.would_store.unchanged).toBe(r2.learners_total * 4);
    });

    it("calls a stored result revised when its status or its value no longer matches, even when its inputs do", async () => {
      const w = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const u = L(); await fullMath(u);
      await cmp(ADMIN, w.version, P1);
      const clean = await dr(ADMIN, w.version, P1); expect(clean.would_store.revised).toBe(0);
      await q("alter table quizbox_league.index_results disable trigger index_results_guard");
      await q("update quizbox_league.index_results set status = 'PROVISIONAL' where policy_version_id = $1::uuid and learner_user_id = $2::uuid and index_code = 'QCOI'", [w.version, u]);
      await q("update quizbox_league.index_results set value = value + 1 where policy_version_id = $1::uuid and learner_user_id = $2::uuid and index_code = 'QMI'", [w.version, u]);
      await q("alter table quizbox_league.index_results enable trigger index_results_guard");
      const r = await dr(ADMIN, w.version, P1);
      expect(r.would_store.revised).toBe(2); expect(r.would_store.needs_reason).toBe(true); expect(r.would_store.unchanged).toBe(clean.would_store.unchanged - 2);
    });
  });
});
