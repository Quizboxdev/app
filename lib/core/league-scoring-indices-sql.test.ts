import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 (slice K): the practice, competitive, coverage and growth indices. The Phase 01 and 02 migrations, the question-time table (G1), the scoring policy (H), the eligibility rule (I), the subject mastery (J) and this migration are applied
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
const MIGRATION = "supabase/migrations/20261205030000_league_scoring_indices.sql";
const ROLLBACK = "supabase/rollback/league_scoring_indices.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY];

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
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices"];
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
const subj = (r: any, node: string) => (r.subjects as any[]).find((s) => s.subject_node_id === node);
const codes = (r: any) => (r.problems as any[]).map((p) => p.code).sort();

let P1 = "", P2 = "", P_OTHER = "";
let main: { policy: string; version: string; code: string };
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
  main = await policyWith();
}, 120_000);
afterAll(async () => { await db.close(); });

// ---------------------------------------------------------------------------------------------------------------------------------- readers of slice K
const ix = (user: string | null, version: string, learnerId: string, period: string) => call<any>(user, "select public.league_indices_preview($1,$2,$3)", [version, learnerId, period]);
const ixf = (user: string | null, learnerId: string, period: string, code: string, on: string | null = null) => call<any>(user, "select public.league_indices_for($1,$2,$3,$4::date)", [learnerId, period, code, on]);
const gp = (user: string | null, version: string, learnerId: string, baseline: string, current: string) => call<any>(user, "select public.league_growth_preview($1,$2,$3,$4)", [version, learnerId, baseline, current]);
const gf = (user: string | null, learnerId: string, baseline: string, current: string, code: string, on: string | null = null) => call<any>(user, "select public.league_growth_for($1,$2,$3,$4,$5::date)", [learnerId, baseline, current, code, on]);
const fp = async (version: string, learnerId: string, period: string, index: string) =>
  (await q<any>("select quizbox_league.index_fingerprint(quizbox_league.policy_defaults() || v.parameters, p.market_id, $3::uuid, $2::uuid, $4) f from quizbox_league.scoring_policy_versions v join quizbox_league.academic_periods p on p.id = $3::uuid where v.id = $1::uuid", [version, learnerId, period, index]))[0].f as string;
// A learner moves to another level on a date: the open enrolment is closed and a new one opens the same day
const moveLevel = async (u: string, on: string, to = "B8") => {
  await q("update quizbox_league.learner_enrolments set valid_to = $2::date, end_reason = 'PROMOTION', ended_by = $3::uuid, ended_at = now() where learner_user_id = $1::uuid and valid_to is null", [u, on, ADMIN]);
  await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1::uuid,$2::uuid,$3::uuid,$4,$5::date,'VERIFIED','ADMIN')", [u, GH, SCHOOL_A, to, on]);
};
const AT3 = "2026-09-15T10:00:00Z", AT4 = "2026-10-20T10:00:00Z";
const missing = (doc: any) => [...(doc.missing_subjects as string[])].sort();

describe("slice K: practice, competitive, coverage and growth indices", () => {
  describe("installed OFF, nothing seeded, nothing existing changed", () => {
    it("ships with its flag false and adds no table", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MASTERY));
      const tables = "select table_schema || '.' || table_name t from information_schema.tables where table_schema in ('public','quizbox_league') order by 1";
      const before = (await d.query<any>(tables)).rows;
      await d.exec(read(MIGRATION));
      expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_indices' and scope_type = 'global'")).rows).toEqual([{ value: false }]);
      expect((await d.query<any>(tables)).rows).toEqual(before);
      await d.close();
    });

    it("refuses every function with QB_FEATURE_DISABLED while its flag is off, and while any flag it needs is off", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MASTERY)); await d.exec(read(MIGRATION));
      const calls = [`select public.league_indices_for('${U(1)}','${id(1)}','abc',null)`, `select public.league_indices_preview('${id(1)}','${U(1)}','${id(1)}')`,
        `select public.league_growth_for('${U(1)}','${id(1)}','${id(2)}','abc',null)`, `select public.league_growth_preview('${id(1)}','${U(1)}','${id(1)}','${id(2)}')`];
      for (const off of FLAGS) {
        await d.exec("reset role");
        await d.exec("update public.platform_settings set value = 'false'::jsonb");
        for (const k of FLAGS.filter((x) => x !== off)) await d.exec(`update public.platform_settings set value = 'true'::jsonb where key = '${k}'`);
        await d.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]); await d.exec("set role authenticated");
        for (const c of calls) await expect(d.query(c), `${off} off: ${c}`).rejects.toThrow(/QB_FEATURE_DISABLED/);
      }
      await d.exec("reset role"); await d.close();
    });

    it("adds objects only: the three hooks of slice H are the only functions that change, and eleven are new", async () => {
      const sig = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core') and p.prokind = 'f' order by 1";
      const d = await newDb(CHAIN); await d.exec(read(MASTERY)); const before = (await d.query<any>(sig)).rows;
      await d.exec(read(MIGRATION));
      const after = (await d.query<any>(sig)).rows;
      const changed = before.filter((b: any) => after.find((a: any) => a.s === b.s)?.h !== b.h).map((b: any) => b.s).sort();
      expect(changed).toEqual(["quizbox_league.policy_extension_defaults()", "quizbox_league.policy_extension_keys()", "quizbox_league.policy_extension_problems(jsonb)"]);
      expect(after.length - before.length).toBe(11);
      await d.close();
    });

    it("can be applied twice", async () => {
      const d = await newDb(CHAIN); await d.exec(read(MASTERY)); await d.exec(read(MIGRATION)); await d.exec(read(MIGRATION));
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_indices'")).rows[0].n).toBe(1);
      await d.close();
    });

    it("refuses to install on a database without slice J", async () => {
      const d = await newDb(CHAIN.filter((f) => f !== MASTERY));
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261205020000/); await d.close();
    }, 120_000);

    it("can be rolled back: the functions and the flag go, and the three hooks are exactly as slice I left them", async () => {
      const hooks = "select p.oid::regprocedure::text s, md5(pg_get_functiondef(p.oid)) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'quizbox_league' and p.proname like 'policy\\_extension\\_%' order by 1";
      const all = "select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'quizbox_league', 'quizbox_core')";
      const d = await newDb(CHAIN); await d.exec(read(MASTERY));
      const hooksBefore = (await d.query<any>(hooks)).rows, countBefore = (await d.query<any>(all)).rows[0].n;
      await d.exec(read(MIGRATION)); await d.exec(read(ROLLBACK));
      expect((await d.query<any>(hooks)).rows).toEqual(hooksBefore);
      expect((await d.query<any>(all)).rows[0].n).toBe(countBefore);
      expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_indices'")).rows[0].n).toBe(0);
      expect((await d.query<any>("select quizbox_league.policy_extension_keys() k")).rows[0].k).toHaveLength(4);
      expect((await d.query<any>("select to_regclass('quizbox_league.evidence_ledger') t")).rows[0].t).toBe("quizbox_league.evidence_ledger");
      await d.exec(read(MIGRATION)); await d.close();
    });

    it("lets no browser role run a private function, and lets only signed-in users run the four readers", async () => {
      for (const fn of ["require_indices_on()", "require_indices_admin()", "evidence_list_problems(jsonb,text,text)", "index_params(jsonb,text)", "index_doc(jsonb,uuid,uuid,uuid,text)", "index_fingerprint(jsonb,uuid,uuid,uuid,text)", "index_growth_doc(jsonb,uuid,uuid,uuid,uuid)"]) {
        for (const role of ["anon", "authenticated", "public"]) expect((await q<any>(`select has_function_privilege('${role}', 'quizbox_league.${fn}', 'execute') ok`))[0].ok, `${role} ${fn}`).toBe(false);
      }
      for (const fn of ["league_indices_for(uuid,uuid,text,date)", "league_indices_preview(uuid,uuid,uuid)", "league_growth_for(uuid,uuid,uuid,text,date)", "league_growth_preview(uuid,uuid,uuid,uuid)"]) {
        expect((await q<any>(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(true);
        expect((await q<any>(`select has_function_privilege('anon', 'public.${fn}', 'execute') ok`))[0].ok, fn).toBe(false);
      }
    });
  });

  describe("the two new parameters of a scoring policy (through the hooks of slice H)", () => {
    it("keeps the hooks live: six keys, their defaults and their checks come from this migration", async () => {
      const r = (await q<any>("select quizbox_league.policy_extension_keys() k, quizbox_league.policy_extension_defaults() d, quizbox_league.policy_extension_problems('{}'::jsonb) p"))[0];
      expect(r.k).toEqual(["counted_evidence", "unknown_independence_before", "accepted_enrolment_verification", "repeat_rule", "practice_evidence", "competition_evidence"]);
      expect(Object.keys(r.d).sort()).toEqual([...r.k].sort());
      expect(r.d.practice_evidence).toEqual([{ source: "PRACTICE", quality: "SELF_PACED" }]);
      expect(r.d.competition_evidence).toEqual([{ source: "SPONSOR", quality: "COMPETITION" }, { source: "CHALLENGE", quality: "COMPETITION" }, { source: "INTERSCHOOL", quality: "COMPETITION" }]);
      expect(r.p.map((x: any) => x.code).sort()).toEqual(["COMPETITION_EVIDENCE_NOT_A_LIST", "COUNTED_EVIDENCE_NOT_A_LIST", "ENROLMENT_VERIFICATION_NOT_A_LIST", "PRACTICE_EVIDENCE_NOT_A_LIST", "REPEAT_RULE"]);
    });

    it("stores the defaults in a new draft, and lets a version written before this slice use them", async () => {
      const policy = await mkPolicy(); const v = await draft(ADMIN, policy, P(), D(1));
      const params = (await q<any>("select parameters from quizbox_league.scoring_policy_versions where id = $1", [v.version_id]))[0].parameters;
      expect(params.practice_evidence).toEqual([{ source: "PRACTICE", quality: "SELF_PACED" }]);
      expect(params.competition_evidence).toHaveLength(3);
      const old = await rawVersion({});   // no such key stored at all
      const u = L(); await ans(u, M[1], "CC", { source: "PRACTICE" });
      expect(subj((await ix(ADMIN, old, u, P1)).indices.QPI, MATH)).toMatchObject({ counted_questions: 2 });
    });

    const dryRun = (user: string | null, version: string) => call<any>(user, "select public.league_policy_dry_run($1)", [version]);
    // A draft with a wrong shape is refused outright (LG_POLICY_SHAPE, listing every problem); a right one has no problem.
    const refused = async (over: Record<string, unknown>) => {
      const policy = await mkPolicy();
      try { const v = await draft(ADMIN, policy, P(over), D(1)); return codes(await dryRun(ADMIN2, v.version_id)); }
      catch (e: any) { expect(String(e.message)).toMatch(/LG_POLICY_SHAPE/); return [...String(e.message).matchAll(/"code": "([A-Z_]+)"/g)].map((m) => m[1]).sort(); }
    };

    for (const [key, prefix] of [["practice_evidence", "PRACTICE_EVIDENCE"], ["competition_evidence", "COMPETITION_EVIDENCE"]] as const) {
      it(`refuses a ${key} that is not a list, is empty, holds a bad item, or repeats a pair`, async () => {
        expect(await refused({ [key]: "PRACTICE" })).toEqual([`${prefix}_NOT_A_LIST`]);
        expect(await refused({ [key]: null })).toEqual([`${prefix}_NOT_A_LIST`]);
        expect(await refused({ [key]: [] })).toEqual([`${prefix}_EMPTY`]);
        for (const item of ["PRACTICE", { source: "PRACTICE" }, { source: "PRACTICE", quality: "SELF_PACED", extra: 1 }, { source: "HOMEWORK", quality: "SELF_PACED" }, { source: "PRACTICE", quality: "UNKNOWN" },
          { source: 1, quality: "SELF_PACED" }, { source: "PRACTICE", quality: ["SELF_PACED"] }, { source: null, quality: "SELF_PACED" }, null, 7])
          expect(await refused({ [key]: [item] }), JSON.stringify(item)).toEqual([`${prefix}_ITEM`]);
        expect(await refused({ [key]: [{ source: "MOCK", quality: "SELF_PACED" }, { source: "MOCK", quality: "SELF_PACED" }] })).toEqual([`${prefix}_DUPLICATE`]);
        expect(await refused({ [key]: [{ source: "MOCK", quality: "SELF_PACED" }, { source: "MOCK", quality: "CONTROLLED" }] })).toEqual([]);
      });
    }

    it("leaves the checks of the four earlier parameters as slice I made them", async () => {
      expect(await refused({ counted_evidence: [] })).toEqual(["COUNTED_EVIDENCE_EMPTY"]);
      expect(await refused({ repeat_rule: "LAST_ELIGIBLE" })).toEqual(["REPEAT_RULE"]);
      expect(await refused({ accepted_enrolment_verification: [] })).toEqual(["ENROLMENT_VERIFICATION_EMPTY"]);
      expect(await refused({ unknown_independence_before: "2026-02-30" })).toEqual(["UNKNOWN_INDEPENDENCE_DATE"]);
    });
  });

  describe("QMI, QPI and QCI: the same formula over three separate streams of evidence", () => {
    it("keeps the streams apart: assignments reach QMI only, practice QPI only, and a competition answer QMI and QCI only when the policy lists it for both", async () => {
      const u = L();
      await fullMath(u, "CC", "CC", "CC", "CC"); await fullEng(u, "CCC", "CCC", "CC");                                 // assignments: QMI 100
      await fullMath(u, "WW", "WW", "WW", "WW", { source: "PRACTICE" }); await fullEng(u, "WWW", "WWW", "WW", { source: "PRACTICE", secs: 15 });   // practice: QPI 0
      const r = await ix(ADMIN, main.version, u, P1); const I = r.indices;
      expect(r.problems).toEqual([]);
      expect(I.QMI).toMatchObject({ index: "QMI", status: "OFFICIAL", value: 100, weights_sum: 100, missing_subjects: [] });
      expect(I.QPI).toMatchObject({ index: "QPI", status: "OFFICIAL", value: 0, weights_sum: 100, missing_subjects: [] });
      expect(I.QCI).toMatchObject({ index: "QCI", status: "PROVISIONAL", value: null });
      expect(missing(I.QCI)).toEqual([ENG, MATH].sort());
      expect(subj(I.QMI, MATH)).toMatchObject({ counted_questions: 8, marks_awarded: 8 });
      expect(subj(I.QPI, MATH)).toMatchObject({ counted_questions: 8, marks_awarded: 0 });
      expect(I.QPI.total_seconds).toBe(8 * 15);   // only the English practice answers were timed
      expect(I.QMI.evidence).toMatchObject({ eligible: 16, not_eligible: 16 }); expect(I.QPI.evidence).toMatchObject({ eligible: 16, not_eligible: 16 });
    });

    it("counts sponsor answers in QMI and QCI, challenge answers in QCI only, and an assisted competition answer nowhere", async () => {
      const u = L();
      await fullMath(u, "CC", "CC", "CC", "CC", { source: "SPONSOR" });
      await fullEng(u, "CCC", "CCC", "CC", { source: "CHALLENGE" });
      await ans(u, M[1], "C", { source: "SPONSOR", ind: "ASSISTED" });
      const I = (await ix(ADMIN, main.version, u, P1)).indices;
      expect(I.QMI).toMatchObject({ status: "PROVISIONAL", value: null, missing_subjects: [ENG] });
      expect(subj(I.QMI, MATH)).toMatchObject({ status: "OFFICIAL", mastery: 100, counted_questions: 8 });
      expect(I.QCI).toMatchObject({ status: "OFFICIAL", value: 100, missing_subjects: [] });
      expect(subj(I.QCI, MATH)).toMatchObject({ counted_questions: 8 }); expect(subj(I.QCI, ENG)).toMatchObject({ counted_questions: 8 });
      expect(I.QCI.evidence).toMatchObject({ eligible: 16, not_eligible: 1 });
      expect(I.QPI).toMatchObject({ status: "PROVISIONAL", value: null }); expect(missing(I.QPI)).toEqual([ENG, MATH].sort());
    });

    it("counts interschool answers in QCI only", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW", { source: "INTERSCHOOL" });
      const I = (await ix(ADMIN, main.version, u, P1)).indices;
      expect(subj(I.QCI, MATH)).toMatchObject({ status: "OFFICIAL", mastery: 87.5 });
      expect(subj(I.QMI, MATH)).toMatchObject({ counted_questions: 0 }); expect(subj(I.QPI, MATH)).toMatchObject({ counted_questions: 0 });
    });

    it("follows the lists of the policy: practice evidence that lists assignments makes QPI read assignments, and competition evidence that lists practice makes QCI read practice", async () => {
      const v = await policyWith(P({ practice_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }], competition_evidence: [{ source: "PRACTICE", quality: "SELF_PACED" }] }));
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await ans(u, M[1], "WW", { source: "PRACTICE" });
      const I = (await ix(ADMIN, v.version, u, P1)).indices;
      expect(subj(I.QPI, MATH)).toMatchObject({ counted_questions: 8, marks_awarded: 7 });
      expect(subj(I.QCI, MATH)).toMatchObject({ counted_questions: 2, marks_awarded: 0 });
      expect(subj(I.QMI, MATH)).toMatchObject({ counted_questions: 8, marks_awarded: 7 });
    });

    it("applies the first-answer-per-family rule inside each stream and not across them", async () => {
      const u = L(); const qid = await newQ({ node: M[1], group: "fam-ix-1" }); const twin = await newQ({ node: M[1], group: "fam-ix-1" });
      await ev(u, "PRACTICE", "fam-p1", { q: qid, node: M[1], outcome: "INCORRECT", at: "2026-02-10T10:00:00Z" });
      await ev(u, "PRACTICE", "fam-p2", { q: twin, node: M[1], outcome: "CORRECT", at: "2026-02-10T10:05:00Z" });
      await ev(u, "ASSIGNMENT", "fam-a1", { q: twin, node: M[1], outcome: "CORRECT", at: "2026-02-10T10:10:00Z" });
      const I = (await ix(ADMIN, main.version, u, P1)).indices;
      expect(subj(I.QPI, MATH)).toMatchObject({ counted_questions: 1, marks_awarded: 0 });   // the first practice answer of the family; the second is a repeat
      expect(subj(I.QMI, MATH)).toMatchObject({ counted_questions: 1, marks_awarded: 1 });   // the assignment answer is the first of its own stream
    });

    it("rounds every index at the decimals of the policy, with the same value for the same inputs under any stream", async () => {
      const zero = await policyWith(P({ score_decimals: 0 }));
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW", { source: "PRACTICE" }); await fullEng(u, "CCC", "CCC", "CW", { source: "PRACTICE" });   // 87.5 and 87.5
      expect((await ix(ADMIN, zero.version, u, P1)).indices.QPI).toMatchObject({ status: "OFFICIAL", value: 88 });
      expect((await ix(ADMIN, main.version, u, P1)).indices.QPI).toMatchObject({ status: "OFFICIAL", value: 87.5 });
    });
  });

  describe("QCOI: how much of the curriculum was genuinely assessed", () => {
    it("is the weights times the coverage of each subject, whatever the answers were", async () => {
      const right = L(); await fullMath(right); await ans(right, E[1], "CCC"); await ans(right, E[2], "C");   // Mathematics 8 of 8, English 4 of 8
      const wrong = L(); await fullMath(wrong, "WW", "WW", "WW", "WW"); await ans(wrong, E[1], "WWW"); await ans(wrong, E[2], "W");
      for (const u of [right, wrong]) {
        const d = (await ix(ADMIN, main.version, u, P1)).indices.QCOI;
        expect(d).toMatchObject({ index: "QCOI", status: "OFFICIAL", value: 80, weights_sum: 100, total_seconds: null, completed_at: null });   // 0.6 x 100 + 0.4 x 50
        expect(subj(d, MATH).coverage_pct).toBe(100); expect(subj(d, ENG).coverage_pct).toBe(50);
      }
    });

    it("rounds at the decimals of the policy, half away from zero", async () => {
      const u = L(); await ans(u, M[1], "CC"); await ans(u, M[2], "CC"); await ans(u, M[3], "C");   // Mathematics 5 of 8 = 62.5, English nothing
      expect((await ix(ADMIN, main.version, u, P1)).indices.QCOI).toMatchObject({ status: "OFFICIAL", value: 37.5 });
      const zero = await policyWith(P({ score_decimals: 0 }));
      expect((await ix(ADMIN, zero.version, u, P1)).indices.QCOI.value).toBe(38);
    });

    it("counts the answers that count for QMI, and neither practice nor competition answers the policy does not list for it", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC", { source: "PRACTICE" }); await fullEng(u, "CCC", "CCC", "CC", { source: "CHALLENGE" });
      const I = (await ix(ADMIN, main.version, u, P1)).indices;
      expect(I.QCOI).toMatchObject({ status: "OFFICIAL", value: 0 });
      expect(subj(I.QPI, MATH).coverage_pct).toBe(100);
    });

    it("has no figure when the weights do not add to 100 or a required subject has no topic to cover", async () => {
      const half = await rawVersion({ required_subjects: [{ subject_node_id: MATH, weight: 50 }] });
      expect((await ix(ADMIN, half, U(1), P1)).indices.QCOI).toMatchObject({ status: "PROVISIONAL", value: null, weights_sum: 50 });
      const hollow = await rawVersion({ required_subjects: [{ subject_node_id: MATH, weight: 60 }, { subject_node_id: EMPTY, weight: 40 }] });
      const d = (await ix(ADMIN, hollow, U(1), P1)).indices.QCOI;
      expect(d).toMatchObject({ status: "PROVISIONAL", value: null, weights_sum: 100 });
      expect(subj(d, EMPTY)).toMatchObject({ required_questions: 0 });
      const none = await rawVersion({ required_subjects: undefined });
      expect((await ix(ADMIN, none, U(1), P1)).indices.QCOI).toMatchObject({ status: "PROVISIONAL", value: null, weights_sum: 0 });
    });
  });

  describe("QGI: growth between two periods, and the comparisons that are refused", () => {
    let solo: { version: string; code: string }, math: { version: string; code: string };
    beforeAll(async () => {
      solo = await policyWith({ sample_cap: 50, level_codes: ["B7"], required_subjects: [{ subject_node_id: BIG, weight: 100 }] });
      math = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
    });
    const grow = (u: string, v: { version: string }, b = P1, c = P2) => gp(ADMIN, v.version, u, b, c);
    // ten topics of five answers, `n` of them right, the right ones first
    const bigAnswers = async (u: string, right: number, at: string) => {
      let left = right;
      for (let t = 1; t <= 10; t++) { const k = Math.min(5, left); left -= k; await ans(u, BIGT(t), "C".repeat(k) + "W".repeat(5 - k), { at }); }
    };

    it("is the QMI of the current period minus the QMI of the baseline period, in percentage points: 52 to 76 is +24", async () => {
      const u = L(); await bigAnswers(u, 26, AT1); await bigAnswers(u, 38, AT2);
      const r = await grow(u, solo);
      expect(r).toMatchObject({ version_status: "APPROVED", index: "QGI", status: "OFFICIAL", reason: null, value: 24, unit: "percentage points", baseline_period_id: P1, current_period_id: P2, problems: [] });
      expect(r.baseline).toMatchObject({ status: "OFFICIAL", value: 52, levels: ["B7"] }); expect(r.current).toMatchObject({ status: "OFFICIAL", value: 76, levels: ["B7"] });
    });

    it("can be negative, and is zero for the same result", async () => {
      const down = L(); await bigAnswers(down, 38, AT1); await bigAnswers(down, 26, AT2);
      expect((await grow(down, solo)).value).toBe(-24);
      const flat = L(); await bigAnswers(flat, 30, AT1); await bigAnswers(flat, 30, AT2);
      expect((await grow(flat, solo))).toMatchObject({ status: "OFFICIAL", value: 0 });
    });

    it("is the difference of the two indices as shown, not of the unrounded ones", async () => {
      const zero = await policyWith(P({ score_decimals: 0, required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CW"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });   // 87.5 shown as 88, then 100
      expect(await grow(u, zero)).toMatchObject({ status: "OFFICIAL", value: 12 });
      expect(await grow(u, math)).toMatchObject({ status: "OFFICIAL", value: 12.5 });
    });

    it("is refused for the same period, and for a baseline that does not come first, without working anything out", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      for (const [b, c, reason] of [[P1, P1, "SAME_PERIOD"], [P2, P1, "BASELINE_NOT_FIRST"]] as const) {
        const r = await grow(u, math, b, c);
        expect(r).toMatchObject({ status: "REFUSED", reason, value: null, baseline_period_id: b, current_period_id: c, problems: [] });
        expect(r.baseline).toBeUndefined(); expect(r.current).toBeUndefined();
      }
    });

    it("is refused, not estimated, when the learner changed level between the periods", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC"); await moveLevel(u, "2026-06-01"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      const r = await grow(u, math);
      expect(r).toMatchObject({ status: "REFUSED", reason: "LEVEL_NOT_COMPARABLE", value: null });
      expect(r.baseline).toMatchObject({ status: "OFFICIAL", value: 100, levels: ["B7"] }); expect(r.current).toMatchObject({ status: "OFFICIAL", value: 100, levels: ["B8"] });
    });

    it("is refused when the answers of one period were given at two levels", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC"); await moveLevel(u, "2026-10-01");
      await ans(u, M[1], "CC", { at: AT3 }); await ans(u, M[2], "CC", { at: AT3 }); await ans(u, M[3], "CC", { at: AT4 }); await ans(u, M[4], "CC", { at: AT4 });
      const r = await grow(u, math);
      expect(r).toMatchObject({ status: "REFUSED", reason: "LEVEL_NOT_COMPARABLE", value: null }); expect(r.current.levels).toEqual(["B7", "B8"]);
      const w = L(); await ans(w, M[1], "CC", { at: AT3 }); await ans(w, M[2], "CC", { at: AT3 }); await moveLevel(w, "2026-10-01"); await ans(w, M[3], "CC", { at: AT4 }); await ans(w, M[4], "CC", { at: AT4 });
      await fullMath(w, "CC", "CC", "CC", "CC");
      expect(await grow(w, math)).toMatchObject({ status: "REFUSED", reason: "LEVEL_NOT_COMPARABLE" });
    });

    it("compares a learner who stayed at a later level in both periods", async () => {
      const u = L(); await moveLevel(u, "2026-01-01"); await fullMath(u, "CC", "CC", "CC", "CW"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      const r = await grow(u, math);
      expect(r).toMatchObject({ status: "OFFICIAL", value: 12.5 }); expect(r.baseline.levels).toEqual(["B8"]); expect(r.current.levels).toEqual(["B8"]);
    });

    it("is provisional, with the reason, when either period has no official QMI yet", async () => {
      const a = L(); await fullMath(a, "CC", "CC", "CC", "CC", { at: AT2 });
      expect(await grow(a, math)).toMatchObject({ status: "PROVISIONAL", reason: "BASELINE_NOT_OFFICIAL", value: null, baseline: { status: "PROVISIONAL", value: null } });
      const b = L(); await fullMath(b, "CC", "CC", "CC", "CC"); await ans(b, M[1], "CC", { at: AT2 });
      expect(await grow(b, math)).toMatchObject({ status: "PROVISIONAL", reason: "CURRENT_NOT_OFFICIAL", value: null, current: { status: "PROVISIONAL" } });
      const c = L(); await ans(c, M[1], "CC"); await ans(c, M[1], "CC", { at: AT2 });
      expect((await grow(c, math)).reason).toBe("BASELINE_NOT_OFFICIAL");
      const none = L();
      expect(await grow(none, math)).toMatchObject({ status: "PROVISIONAL", reason: "BASELINE_NOT_OFFICIAL", baseline: { levels: [] }, current: { levels: [] } });
    });

    it("names a change of level before an unofficial period when both apply", async () => {
      const u = L(); await ans(u, M[1], "CC"); await moveLevel(u, "2026-06-01"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      expect((await grow(u, math)).reason).toBe("LEVEL_NOT_COMPARABLE");
    });

    it("counts only the evidence of QMI, and ignores practice and competition answers", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC"); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      await ans(u, M[1], "WW", { source: "PRACTICE", at: AT2 }); await ans(u, M[2], "WW", { source: "CHALLENGE", at: AT2 });
      expect(await grow(u, math)).toMatchObject({ status: "OFFICIAL", value: 0 });
    });

    it("returns the problems of a version whose shape is wrong, and no figure", async () => {
      const v = await rawVersion({ time_cap_seconds: "fast" });
      const r = await gp(ADMIN, v, U(1), P1, P2);
      expect(r).toMatchObject({ index: "QGI", version_status: "DRAFT" }); expect(codes(r)).toContain("TIME_CAP_RANGE"); expect(r.value).toBeUndefined(); expect(r.status).toBeUndefined();
    });
  });

  describe("the fingerprint: a hash of exactly the inputs a result rests on", () => {
    it("is the same for the same evidence and changes when the evidence of that index changes", async () => {
      const u = L(); await fullMath(u); const a = await fp(main.version, u, P1, "QMI");
      expect(a).toMatch(/^[0-9a-f]{32}$/); expect(await fp(main.version, u, P1, "QMI")).toBe(a);
      await ans(u, E[1], "C"); expect(await fp(main.version, u, P1, "QMI")).not.toBe(a);
    });

    it("is not changed by evidence of another stream, another period or another learner", async () => {
      const u = L(); await fullMath(u); const qmi = await fp(main.version, u, P1, "QMI"), qpi = await fp(main.version, u, P1, "QPI"), qci = await fp(main.version, u, P1, "QCI");
      await ans(u, M[1], "W", { source: "PRACTICE" });
      expect(await fp(main.version, u, P1, "QMI")).toBe(qmi); expect(await fp(main.version, u, P1, "QPI")).not.toBe(qpi); expect(await fp(main.version, u, P1, "QCI")).toBe(qci);
      await ans(u, M[1], "W", { at: AT2 }); expect(await fp(main.version, u, P1, "QMI")).toBe(qmi);
      await fullMath(L()); expect(await fp(main.version, u, P1, "QMI")).toBe(qmi);
    });

    it("changes with the marks, the time of an answer and the decimals, and is the same for QCOI as for QMI", async () => {
      const a = L(), b = L(); await fullMath(a, "CC", "CC", "CC", "CC", { secs: 10 }); await fullMath(b, "CC", "CC", "CC", "CC", { secs: 11 });
      expect(await fp(main.version, a, P1, "QMI")).not.toBe(await fp(main.version, b, P1, "QMI"));
      const w = L(); await fullMath(w, "CC", "CC", "CC", "CW", { secs: 10 });
      expect(await fp(main.version, a, P1, "QMI")).not.toBe(await fp(main.version, w, P1, "QMI"));
      const one = await policyWith(P({ score_decimals: 1 }));
      expect(await fp(one.version, a, P1, "QMI")).not.toBe(await fp(main.version, a, P1, "QMI"));
      expect(await fp(main.version, a, P1, "QCOI")).toBe(await fp(main.version, a, P1, "QMI"));
    });

    it("changes when the quota of a topic changes", async () => {
      const big = await policyWith(P({ sample_cap: 4 })); const u = L(); await fullMath(u);
      expect(await fp(big.version, u, P1, "QMI")).not.toBe(await fp(main.version, u, P1, "QMI"));
    });
  });

  describe("who may read what", () => {
    it("lets the learner, an administrator and a guardian with consent read the four indices under the policy in force, and nobody else", async () => {
      const u = U(90); await fullMath(u); await fullEng(u);
      for (const user of [u, ADMIN, GUARDIAN]) {
        const r = await ixf(user, u, P1, main.code);
        expect(r, user).toMatchObject({ policy_version_id: main.version, version_no: 1, applies_on: TODAY, period_id: P1, learner_user_id: u, problems: [] });
        expect(Object.keys(r.indices).sort()).toEqual(["QCI", "QCOI", "QMI", "QPI"]);
        expect(r.indices.QMI).toMatchObject({ status: "OFFICIAL", value: 100 }); expect(r.content_hash).toMatch(/^[0-9a-f]{64}$/);
      }
      for (const user of [U(2), STAFF, MEMBER]) expect(await ixf(user, u, P1, main.code), user).toBeNull();
      await bad(SUSPENDED, "select public.league_indices_for($1,$2,$3,null)", [u, P1, main.code], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_indices_for($1,$2,$3,null)", [u, P1, main.code], /permission denied/);
    });

    it("gives null for an unknown period or code or a date before any version applies, and refuses missing arguments", async () => {
      expect(await ixf(ADMIN, U(1), id(1), main.code)).toBeNull();
      expect(await ixf(ADMIN, U(1), P1, "no-such-policy")).toBeNull();
      expect(await ixf(ADMIN, U(1), P1, main.code, D(-30))).toBeNull();
      for (const args of [[null, P1, main.code], [U(1), null, main.code], [U(1), P1, null]]) await bad(ADMIN, "select public.league_indices_for($1,$2,$3,null)", args, /LG_ARGUMENT_REQUIRED/);
    });

    it("reads the version in force on the date asked: the same answers under two versions of a policy", async () => {
      const two = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const v2 = await approveV(two.policy, P({ sample_cap: 4, required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), 2);
      const u = L(); await ans(u, M[1], "WC"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const a = await ixf(ADMIN, u, P1, two.code), b = await ixf(ADMIN, u, P1, two.code, D(2));
      expect(a).toMatchObject({ policy_version_id: two.version, version_no: 1 }); expect(a.indices.QMI).toMatchObject({ status: "OFFICIAL", value: 87.5 });
      expect(b).toMatchObject({ policy_version_id: v2.version_id, version_no: 2 }); expect(b.indices.QMI).toMatchObject({ status: "OFFICIAL", value: 100 });
    });

    it("lets the learner, an administrator and a guardian with consent read growth, and nobody else", async () => {
      const u = U(90); await fullMath(u, "CC", "CC", "CC", "CC", { at: AT2 });
      const one = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      for (const user of [u, ADMIN, GUARDIAN]) {
        const r = await gf(user, u, P1, P2, one.code);
        expect(r, user).toMatchObject({ policy_version_id: one.version, version_no: 1, applies_on: TODAY, learner_user_id: u, index: "QGI", status: "OFFICIAL", value: 0 });
        expect(r.content_hash).toMatch(/^[0-9a-f]{64}$/);
      }
      for (const user of [U(2), STAFF, MEMBER]) expect(await gf(user, u, P1, P2, one.code), user).toBeNull();
      await bad(SUSPENDED, "select public.league_growth_for($1,$2,$3,$4,null)", [u, P1, P2, one.code], /LG_NOT_AUTHORISED/);
      await bad(null, "select public.league_growth_for($1,$2,$3,$4,null)", [u, P1, P2, one.code], /permission denied/);
    });

    it("gives null growth for an unknown period, code or date, refuses missing arguments and a market mismatch", async () => {
      expect(await gf(ADMIN, U(1), id(1), P2, main.code)).toBeNull(); expect(await gf(ADMIN, U(1), P1, id(1), main.code)).toBeNull();
      expect(await gf(ADMIN, U(1), P1, P2, "no-such-policy")).toBeNull(); expect(await gf(ADMIN, U(1), P1, P2, main.code, D(-30))).toBeNull();
      for (const args of [[null, P1, P2, main.code], [U(1), null, P2, main.code], [U(1), P1, null, main.code], [U(1), P1, P2, null]]) await bad(ADMIN, "select public.league_growth_for($1,$2,$3,$4,null)", args, /LG_ARGUMENT_REQUIRED/);
      await bad(ADMIN, "select public.league_growth_for($1,$2,$3,$4,null)", [U(1), P1, P_OTHER, main.code], /LG_PERIOD_MARKET/);
    });

    it("lets only administrators preview, and refuses a missing version, period or learner", async () => {
      await bad(MEMBER, "select public.league_indices_preview($1,$2,$3)", [main.version, U(1), P1], /LG_NOT_AUTHORISED/);
      await bad(SUSPENDED, "select public.league_indices_preview($1,$2,$3)", [main.version, U(1), P1], /LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_indices_preview($1,$2,$3)", [id(1), U(1), P1], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_indices_preview($1,$2,$3)", [main.version, U(1), id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_indices_preview($1,$2,$3)", [main.version, U(1), P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_indices_preview($1,null,$2)", [main.version, P1], /LG_ARGUMENT_REQUIRED/);
      await bad(MEMBER, "select public.league_growth_preview($1,$2,$3,$4)", [main.version, U(1), P1, P2], /LG_NOT_AUTHORISED/);
      await bad(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [id(1), U(1), P1, P2], /LG_POLICY_VERSION_NOT_FOUND/);
      await bad(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [main.version, U(1), id(1), P2], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [main.version, U(1), P1, id(1)], /LG_PERIOD_NOT_FOUND/);
      await bad(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [main.version, U(1), P1, P_OTHER], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [main.version, U(1), P_OTHER, P2], /LG_PERIOD_MARKET/);
      await bad(ADMIN, "select public.league_growth_preview($1,null,$2,$3)", [main.version, P1, P2], /LG_ARGUMENT_REQUIRED/);
    });

    it("says what approval would still refuse for a draft, and returns the problems of a version whose shape is wrong, with no figure", async () => {
      const policy = await mkPolicy();
      const d = await draft(ADMIN, policy, P({ required_subjects: [{ subject_node_id: MATH, weight: 50 }] }), D(5));
      const r = await ix(ADMIN2, d.version_id, U(1), P1);
      expect(r).toMatchObject({ status: "DRAFT", problems: [] }); expect((r.content_problems as any[]).map((p) => p.code)).toContain("WEIGHTS_NOT_100");
      expect(r.indices.QMI).toMatchObject({ status: "PROVISIONAL", weights_sum: 50 });
      const v = await rawVersion({ practice_evidence: [] });
      const bad1 = await ix(ADMIN, v, U(1), P1);
      expect(codes(bad1)).toEqual(["PRACTICE_EVIDENCE_EMPTY"]); expect(bad1.indices).toBeNull(); expect(bad1.content_problems).toBeNull();
    });

    it("refuses an unknown index name inside the database", async () => {
      await expect(q("select quizbox_league.index_doc(quizbox_league.policy_defaults() || $1::jsonb, $2::uuid, $3::uuid, $4::uuid, 'QXI')", [JSON.stringify(P()), GH, P1, U(1)])).rejects.toThrow(/LG_INDEX_UNKNOWN/);
      await expect(q("select quizbox_league.index_doc(quizbox_league.policy_defaults() || $1::jsonb, $2::uuid, $3::uuid, $4::uuid, null)", [JSON.stringify(P()), GH, P1, U(1)])).rejects.toThrow(/LG_INDEX_UNKNOWN/);
    });
  });

  describe("reads write nothing, and the same evidence and policy always give the same answer", () => {
    it("changes no row of any table when every reader is called", async () => {
      const tables = ["quizbox_league.evidence_ledger", "quizbox_league.evidence_status_events", "quizbox_league.question_ttf", "quizbox_league.scoring_policies", "quizbox_league.scoring_policy_versions", "quizbox_league.scoring_policy_events", "public.audit_logs", "public.platform_settings", "public.questions"];
      const snap = async () => Promise.all(tables.map((t) => count(t)));
      const before = await snap();
      await ixf(ADMIN, U(1), P1, main.code); await ix(ADMIN, main.version, U(1), P1); await gf(ADMIN, U(1), P1, P2, main.code); await gp(ADMIN, main.version, U(1), P1, P2);
      expect(await snap()).toEqual(before);
    });

    it("gives the same answer twice, and the same answer for a learner when other people's evidence changes", async () => {
      const u = L(); await fullMath(u); await fullEng(u); await ans(u, M[1], "C", { source: "PRACTICE" });
      const first = await ix(ADMIN, main.version, u, P1), firstGrowth = await gp(ADMIN, main.version, u, P1, P2);
      expect(await ix(ADMIN, main.version, u, P1)).toEqual(first); expect(await gp(ADMIN, main.version, u, P1, P2)).toEqual(firstGrowth);
      const w = L(); await fullMath(w); await fullEng(w, "WWW", "WWW", "WW", { source: "CHALLENGE" });
      await ev(U(5), "ASSIGNMENT", "elsewhere-ix", { node: M[1] });
      expect(await ix(ADMIN, main.version, u, P1)).toEqual(first); expect(await gp(ADMIN, main.version, u, P1, P2)).toEqual(firstGrowth);
    });

    it("works the indices of a learner with no evidence at all as empty, not as an error", async () => {
      const u = L(); const r = await ix(ADMIN, main.version, u, P1);
      for (const k of ["QMI", "QPI", "QCI"]) expect(r.indices[k]).toMatchObject({ status: "PROVISIONAL", value: null, total_seconds: 0, completed_at: null });
      expect(r.indices.QCOI).toMatchObject({ status: "OFFICIAL", value: 0 });
    });
  });

  // Cases found by mutation testing: each one pins a rule that a changed copy of the migration used to get away with.
  describe("rules pinned after mutation testing", () => {
    const code = async (version: string) => (await q<any>("select p.code from quizbox_league.scoring_policies p join quizbox_league.scoring_policy_versions v on v.policy_id = p.id where v.id = $1", [version]))[0].code as string;
    // A version the owner of the database approves straight in the table, for parameters the draft function refuses
    const forceApproved = async (params: Record<string, unknown>) => {
      const v = await rawVersion(params);
      await q("update quizbox_league.scoring_policy_versions set status = 'APPROVED', decided_by = $2::uuid, decided_at = now(), content_hash = repeat('a', 64), effective_from = $3::date where id = $1::uuid", [v, ADMIN2, D(-30)]);
      return v;
    };

    it("reads QMI, QPI, QCI and QCOI each from its own stream through the reader of a learner, not only through the preview", async () => {
      const u = L();
      await fullMath(u, "WW", "WW", "WW", "WW"); await fullEng(u, "WWW", "WWW", "WW");                                   // assignments, all wrong: QMI 0
      await fullMath(u, "CC", "CC", "CC", "CC", { source: "PRACTICE" }); await fullEng(u, "CCC", "CCC", "CC", { source: "PRACTICE" });   // practice, all right: QPI 100
      await fullMath(u, "CC", "CC", "CC", "CC", { source: "CHALLENGE" }); await fullEng(u, "CCC", "CCC", "CC", { source: "CHALLENGE" });   // competition, all right: QCI 100
      const r = await ixf(ADMIN, u, P1, main.code);
      expect(r.indices.QMI).toMatchObject({ index: "QMI", status: "OFFICIAL", value: 0 });
      expect(r.indices.QPI).toMatchObject({ index: "QPI", status: "OFFICIAL", value: 100 });
      expect(r.indices.QCI).toMatchObject({ index: "QCI", status: "OFFICIAL", value: 100 });
      expect(r.indices.QCOI).toMatchObject({ index: "QCOI", status: "OFFICIAL", value: 100 });
    });

    it("says when the counted set was completed: the latest counted answer of the stream", async () => {
      const u = L(); await fullMath(u); await fullEng(u);
      const d = (await ix(ADMIN, main.version, u, P1)).indices.QMI;
      expect(d.completed_at).not.toBeNull(); expect(new Date(d.completed_at).toISOString()).toBe(new Date(new Date(AT1).getTime() + 2 * 60_000).toISOString());
    });

    it("works on parameters it is given directly: defaults are filled in, and a wrong shape comes back as problems and no figure", async () => {
      const u = L(); await fullMath(u); await fullEng(u);
      const direct = (params: unknown, index: string) => q<any>("select quizbox_league.index_doc($1::jsonb, $2::uuid, $3::uuid, $4::uuid, $5) d", [JSON.stringify(params), GH, P1, u, index]).then((r) => r[0].d);
      for (const index of ["QMI", "QPI", "QCI"]) expect(await direct(P(), index), index).toMatchObject({ index, problems: [] });
      const wrong = await direct({ ...P(), time_cap_seconds: "fast" }, "QMI");
      expect(wrong.problems.map((p: any) => p.code)).toContain("TIME_CAP_RANGE"); expect(wrong.value).toBeUndefined(); expect(wrong.status).toBeUndefined();
      await expect(q("select quizbox_league.index_doc($1::jsonb, $2::uuid, $3::uuid, $4::uuid, 'QXI')", [JSON.stringify(P()), GH, P1, u])).rejects.toThrow(/LG_INDEX_UNKNOWN/);
    });

    it("gives null, not a figure, for an unknown period and for a version in force that is wrong in shape", async () => {
      const u = L(); await fullMath(u);
      expect(await ixf(ADMIN, u, id(9990), main.code)).toBeNull();
      expect(await gf(ADMIN, u, id(9990), P2, main.code)).toBeNull(); expect(await gf(ADMIN, u, P1, id(9990), main.code)).toBeNull();
      const v = await forceApproved({ time_cap_seconds: "fast" });
      const r = await ixf(ADMIN, u, P1, await code(v));
      expect(r).toMatchObject({ policy_version_id: v, indices: null }); expect((r.problems as any[]).map((p) => p.code)).toContain("TIME_CAP_RANGE");
    });

    it("changes its fingerprint when the time of an answer arrives later, and when only the quota of a topic changes", async () => {
      const u = L(); const refs = await ans(u, M[1], "CC"); await ans(u, M[2], "CC"); await ans(u, M[3], "CC"); await ans(u, M[4], "CC");
      const a = await fp(main.version, u, P1, "QMI");
      await ttf(refs[0], 20); const b = await fp(main.version, u, P1, "QMI"); expect(b).not.toBe(a);
      const wide = await policyWith(P({ sample_cap: 12 }));   // the same eight answers are all in the sample, but each Mathematics topic now has a quota of three
      expect(await fp(wide.version, u, P1, "QMI")).not.toBe(b);
    });

    it("refuses growth when the baseline starts on the same day as the period (the readers never see two periods of one market that overlap, so it is called with a period of another market)", async () => {
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC");
      const direct = (baseline: string, current: string) => q<any>("select quizbox_league.index_growth_doc($1::jsonb, $2::uuid, $3::uuid, $4::uuid, $5::uuid) d", [JSON.stringify(P()), GH, baseline, current, u]).then((r) => r[0].d);
      expect(await direct(P1, P_OTHER)).toMatchObject({ status: "REFUSED", reason: "BASELINE_NOT_FIRST", value: null });
      expect(await direct(P_OTHER, P1)).toMatchObject({ status: "REFUSED", reason: "BASELINE_NOT_FIRST", value: null });
    });

    it("takes the levels of growth from the answers that count only: an assisted answer at another level changes nothing", async () => {
      const math = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const u = L(); await fullMath(u, "CC", "CC", "CC", "CC");
      await moveLevel(u, "2026-03-01"); await ans(u, M[1], "C", { ind: "ASSISTED", at: "2026-03-15T10:00:00Z" }); await moveLevel(u, "2026-04-01", "B7");   // an assisted answer given at B8 in the baseline period
      await fullMath(u, "CC", "CC", "CC", "CW", { at: AT2 });
      await moveLevel(u, "2026-11-01"); await ans(u, M[1], "C", { ind: "ASSISTED", at: "2026-11-15T10:00:00Z" });                                              // and one in the current period
      const r = await gp(ADMIN, math.version, u, P1, P2);
      expect(r).toMatchObject({ status: "OFFICIAL", reason: null, value: -12.5 }); expect(r.baseline.levels).toEqual(["B7"]); expect(r.current.levels).toEqual(["B7"]);
    });

    it("does not call a missing period a change of level: growth to a period without answers is provisional", async () => {
      const math = await policyWith(P({ required_subjects: [{ subject_node_id: MATH, weight: 100 }] }));
      const u = L(); await ans(u, M[1], "CC"); await moveLevel(u, "2026-03-01"); await ans(u, M[2], "CC", { at: "2026-03-20T10:00:00Z" });   // two levels in the baseline, nothing in the current period
      const r = await gp(ADMIN, math.version, u, P1, P2);
      expect(r.status).toBe("PROVISIONAL"); expect(r.reason).not.toBe("LEVEL_NOT_COMPARABLE"); expect(r.value).toBeNull();
    });

    it("keeps every function closed to anon, whatever the default privileges of the project grant", async () => {
      const d = new PGlite();
      await d.exec(base); await d.exec("create schema if not exists quizbox_league; alter default privileges in schema public grant execute on functions to anon, authenticated; alter default privileges in schema quizbox_league grant execute on functions to anon, authenticated;");
      await d.exec(sources);
      for (const f of CHAIN) await d.exec(read(f));
      await d.exec(read(MIGRATION));
      const fns = ["public.league_indices_for(uuid,uuid,text,date)", "public.league_indices_preview(uuid,uuid,uuid)", "public.league_growth_for(uuid,uuid,uuid,text,date)", "public.league_growth_preview(uuid,uuid,uuid,uuid)"];
      for (const fn of fns) expect((await d.query<any>(`select has_function_privilege('anon', '${fn}', 'execute') a, has_function_privilege('authenticated', '${fn}', 'execute') b`)).rows[0], fn).toEqual({ a: false, b: true });
      const priv = ["quizbox_league.require_indices_on()", "quizbox_league.require_indices_admin()", "quizbox_league.evidence_list_problems(jsonb,text,text)", "quizbox_league.index_params(jsonb,text)", "quizbox_league.index_doc(jsonb,uuid,uuid,uuid,text)", "quizbox_league.index_fingerprint(jsonb,uuid,uuid,uuid,text)", "quizbox_league.index_growth_doc(jsonb,uuid,uuid,uuid,uuid)"];
      for (const fn of priv) expect((await d.query<any>(`select has_function_privilege('anon', '${fn}', 'execute') a, has_function_privilege('authenticated', '${fn}', 'execute') b`)).rows[0], fn).toEqual({ a: false, b: false });
      await d.close();
    });
  });
});
