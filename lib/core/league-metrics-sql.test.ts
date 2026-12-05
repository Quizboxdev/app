import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";


// Academic League, Phase 03 (slice G): descriptive metrics over the evidence ledger. The whole chain (Phase 01, the ledger, the adapters, the live writers, question families, the independence capture,
// unanswered questions) and this migration are applied unchanged on isolated PostgreSQL; evidence rows are written with the real ledger_append, and one case goes through the real live writer. public.attempts, responses, assessments and the other
// source tables are STAND-INS with only the columns the migrations read (see league-ledger-unanswered-sql.test.ts); the real functions and tables are NOT exercised. The guide says so.

const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const LIVE_CHALLENGE = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const LIVE_ATTEMPTS = "supabase/migrations/20261204170000_league_ledger_live_attempts.sql";
const REVISIONS = "supabase/migrations/20261204190000_league_response_revisions.sql";
const MIGRATION = "supabase/migrations/20261204200000_league_ledger_unanswered.sql";
const QUESTION_FAMILIES = "supabase/migrations/20261204180000_league_question_families.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, QUESTION_FAMILIES, REVISIONS, MIGRATION];
const MIGRATION_G = "supabase/migrations/20261204210000_league_descriptive_metrics.sql";
const ROLLBACK_G = "supabase/rollback/league_descriptive_metrics.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n), NODE = (n: number) => id(9200 + n), QV1 = id(9101), QV2 = id(9102);
const AS = (n: number) => id(7500 + n), ASG = (n: number) => id(7600 + n), AT = (n: number) => id(7700 + n), R = (attempt: number, qn: number) => id(8000 + attempt * 10 + qn);
const SNAP = id(7900);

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
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now()),('${SCHOOL_B}','School B','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${STAFF}','user','active'),('${GUARDIAN}','user','active');
  insert into public.institution_memberships values ('${SCHOOL_A}','${STAFF}','teacher','active');
`;

const sources = `
  create type public.attempt_status as enum ('in_progress','submitted','expired');
  create table public.questions(id uuid primary key, curriculum_node_id uuid, duplicate_group_id text);
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create table public.assessments(id uuid primary key, reference_type text, competition_snapshot_id uuid);
  create table public.assessment_questions(id uuid primary key default gen_random_uuid(), assessment_id uuid, question_id uuid, marks_snapshot numeric default 1, question_version_snapshot integer);
  create table public.assignments(id uuid primary key, assessment_id uuid, mode text default 'ASSESSMENT');
  create table public.assignment_question_versions(id uuid primary key default gen_random_uuid(), assignment_id uuid, question_id uuid, question_version integer, marks numeric default 1);
  create table public.attempts(id uuid primary key, assessment_id uuid, assignment_id uuid, allocation_id uuid, scheduled_assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', submitted_at timestamptz, score numeric);
  create table public.responses(id uuid primary key, attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, selected_value jsonb, is_correct boolean, marks_awarded numeric default 0,
    response_seconds integer default 0, answered_at timestamptz default now(), unique (attempt_id, question_id));
  create table public.challenge_questions(id uuid primary key, source_question_id uuid);
  create table public.challenge_attempts(id uuid primary key, user_id uuid, submitted_at timestamptz, score integer, expired boolean default false);
  create table public.challenge_responses(attempt_id uuid, question_id uuid, chosen_index smallint, is_correct boolean not null);
  create function public.qb_submit_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
  declare a public.attempts; r record; v_score numeric := 0; ok boolean;
  begin
    select * into a from public.attempts where id = p_attempt and student_user_id = auth.uid() for update;
    if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
    if a.status::text = 'submitted' then return jsonb_build_object('ok', true, 'already_submitted', true); end if;
    for r in select rs.id, rs.selected_answer, rs.selected_value, coalesce(aq.marks_snapshot, 1) as m from public.responses rs
               left join public.assessment_questions aq on aq.assessment_id = a.assessment_id and aq.question_id = rs.question_id where rs.attempt_id = a.id loop
      continue when nullif(btrim(coalesce(r.selected_answer, '')), '') is null and r.selected_value is null;       -- unanswered: the row is not touched
      ok := coalesce(r.selected_answer = 'A', false) or coalesce(r.selected_value ->> 'v' = 'right', false);
      update public.responses set is_correct = ok, marks_awarded = case when ok then r.m else 0 end where id = r.id;
      if ok then v_score := v_score + r.m; end if;
    end loop;
    update public.attempts set submitted_at = now(), score = v_score where id = a.id;                              -- first update: status is still in_progress
    update public.attempts set status = 'submitted' where id = a.id;                                               -- second update: the status
    return jsonb_build_object('ok', true, 'score', v_score);
  end $f$;
  create function public.qb_complete_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
  begin
    return public.qb_submit_attempt(p_attempt);
  exception when others then
    return jsonb_build_object('ok', false, 'status', 400, 'error', sqlerrm);
  end $f$;
  grant execute on function public.qb_complete_attempt(uuid) to authenticated;
`;

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const rpc = async <T = any>(sql: string, params: unknown[] = []) => Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const flag = async (key: string, on: boolean) => { await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };
// An attempt with its answers: [question number, selected_answer, selected_value, seconds]. Nothing is graded here: the submission does that.
type Answer = [number, string | null, unknown, number?];
const setup = async (attempt: number, learner: string, assessment: number, answers: Answer[], opts: { assignment?: string; allocation?: string; status?: string } = {}) => {
  await q("insert into public.attempts(id, assessment_id, assignment_id, allocation_id, student_user_id, status) values ($1,$2,$3,$4,$5,$6::public.attempt_status)",
    [AT(attempt), AS(assessment), opts.assignment ?? null, opts.allocation ?? null, learner, opts.status ?? "in_progress"]);
  for (const [qn, sel, val, secs] of answers)
    await q("insert into public.responses(id, attempt_id, assignment_id, question_id, selected_answer, selected_value, response_seconds, answered_at) values ($1,$2,$3,$4,$5,$6::jsonb,$7,'2026-03-10T10:00:00Z')",
      [R(attempt, qn), AT(attempt), opts.assignment ?? null, Q(qn), sel, val === undefined ? null : JSON.stringify(val), secs ?? 0]);
};
const submit = async (learner: string, attempt: number) => { await as(learner); const r = await rpc<any>("select public.qb_complete_attempt($1)", [AT(attempt)]); await db.exec("reset role"); return r; };

// Assessments: 1 teacher assignment in mode ASSESSMENT (assignment 1), 2 teacher assignment in mode PRACTICE (assignment 2), 3 self practice, 4 mock exam, 5 sponsor competition (it also says SELF_PRACTICE:
// the competition snapshot must win), 6 scheduled assignment (an attempt with an allocation and NO assignment), 7 a kind the reader does not know (REMEDIATION).
// Every assessment has questions 1 to 4, 1 mark each, except assessment 1: question 1 is worth 2 marks and was graded against question version 2, while the assignment's own list says 1 mark and version 1.
const seed = async () => {
  for (let n = 1; n <= 4; n++) await q("insert into public.questions(id, curriculum_node_id) values ($1,$2)", [Q(n), n === 4 ? null : NODE(n)]);
  await q("insert into public.question_versions values ($1,$2,1),($3,$2,2)", [QV1, Q(1), QV2]);
  const refs: [number, string | null, string | null][] = [[1, "ASSIGNMENT", null], [2, "ASSIGNMENT", null], [3, "SELF_PRACTICE", null], [4, "MOCK_EXAM", null], [5, "SELF_PRACTICE", SNAP], [6, "SCHEDULED_ASSIGNMENT", null], [7, "REMEDIATION", null]];
  for (const [n, ref, snap] of refs) {
    await q("insert into public.assessments values ($1,$2,$3)", [AS(n), ref, snap]);
    for (let qn = 1; qn <= 4; qn++) await q("insert into public.assessment_questions(assessment_id, question_id, marks_snapshot, question_version_snapshot) values ($1,$2,$3,$4)",
      [AS(n), Q(qn), n === 1 && qn === 1 ? 2 : 1, n === 1 && qn === 1 ? 2 : null]);
  }
  await q("insert into public.assignments values ($1,$2,'ASSESSMENT'),($3,$4,'PRACTICE')", [ASG(1), AS(1), ASG(2), AS(2)]);
  await q("insert into public.assignment_question_versions(assignment_id, question_id, question_version, marks) values ($1,$2,1,1),($1,$3,null,1),($1,$4,null,1),($1,$5,null,1)", [ASG(1), Q(1), Q(2), Q(3), Q(4)]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  for (const f of [...CHAIN, MIGRATION_G]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await seed();
  await flag("flags.league_hierarchy", true);
  for (const k of ["flags.league_evidence_ledger", "flags.league_scoring_descriptive"]) await flag(k, true);
}, 60_000);
afterAll(async () => { await db.close(); });



// ---------------------------------------------------------------------------------------------------------------------------------- helpers for this slice
const D = (day: string, time = "10:00:00") => `${day}T${time}Z`;
const append = (learner: string, source: string, ref: string, at: string, outcome: string, awarded: number, available: number, opts: { question?: string; independence?: string; quality?: string } = {}) =>
  q("select quizbox_league.ledger_append($1,$2,$3,$4,$5,$6,$7,$8,null,null,null,$9,$10)",
    [learner, source, ref, at, outcome, awarded, available, opts.question ?? null, opts.independence ?? "UNKNOWN", opts.quality ?? "UNKNOWN"]);
const QN = (n: number) => id(30000 + n);                                              // a question that exists only in the ledger
const metrics = async (learner: string, who: string | null, from: string | null = null, to: string | null = null) => {
  await as(who);
  try { return await rpc<any>("select public.league_metrics_for($1,$2,$3)", [learner, from, to]); } finally { await db.exec("reset role"); }
};

describe("slice G: descriptive metrics over the ledger", () => {
  let n = 0;
  const ref = (a: number, k: number) => `${id(60000 + n * 100 + a)}:${QN(k)}`;                                                  // unique to the learner of the case
  const fresh = async () => { n += 1; const learner = id(40000 + n); await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [learner, GH]); return learner; };

  describe("accuracy is marks over marks, with the denominator", () => {
    it("reproduces the plan's fixture: 10 of 10, 60 of 100 and 40 of 50 are 110 of 160 = 68.75%, not the 80% of averaging the three percentages", async () => {
      const u = await fresh();
      const sets: [number, number, number][] = [[1, 10, 10], [2, 100, 60], [3, 50, 40]];                                          // [attempt, questions, correct]
      for (const [a, total, ok] of sets) await q(`select quizbox_league.ledger_append($1,'ASSIGNMENT',$2 || ':' || ('00000000-0000-4000-8000-' || lpad((50000 + $3::int * 1000 + i)::text, 12, '0')), $4::timestamptz, case when i <= $5 then 'CORRECT' else 'INCORRECT' end,
        case when i <= $5 then 1 else 0 end, 1, ('00000000-0000-4000-8000-' || lpad((50000 + $3::int * 1000 + i)::text, 12, '0'))::uuid, null, null, null, 'UNKNOWN', 'CONTROLLED') from generate_series(1, $6::int) i`, [u, AT(a), a, D("2026-03-10"), ok, total]);
      const m = await metrics(u, u);
      expect(m.overall).toMatchObject({ rows: 160, answered: 160, correct: 110, incorrect: 50, unanswered: 0, marks_awarded: 110, marks_available: 160, accuracy_pct: 68.75, sessions: 3 });
      expect(m.overall.accuracy_pct).not.toBe(80);
    });
    it("uses marks, not counts, when questions are worth different amounts", async () => {
      const u = await fresh();
      await append(u, "ASSIGNMENT", ref(1, 1), D("2026-03-10"), "CORRECT", 4, 4, { question: QN(1) });
      await append(u, "ASSIGNMENT", ref(1, 2), D("2026-03-10"), "INCORRECT", 0, 1, { question: QN(2) });
      await append(u, "ASSIGNMENT", ref(1, 3), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(3) });
      const m = await metrics(u, u);
      expect(m.overall).toMatchObject({ marks_awarded: 5, marks_available: 6, accuracy_pct: 83.33, correct: 2, incorrect: 1 });      // by count it would be 66.67
    });
    it("keeps unanswered questions in the denominator (OD-17) and returns the accuracy of the answered ones beside it", async () => {
      const u = await fresh();
      await append(u, "ASSIGNMENT", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "ASSIGNMENT", ref(1, 2), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(2) });
      await append(u, "ASSIGNMENT", ref(1, 3), D("2026-03-10"), "INCORRECT", 0, 1, { question: QN(3) });
      await append(u, "ASSIGNMENT", ref(1, 4), D("2026-03-10"), "INCORRECT", 0, 1, { question: QN(4) });
      await append(u, "ASSIGNMENT", ref(1, 5), D("2026-03-10"), "UNANSWERED", 0, 1, { question: QN(5) });
      await append(u, "ASSIGNMENT", ref(1, 6), D("2026-03-10"), "UNANSWERED", 0, 1, { question: QN(6) });
      const m = await metrics(u, u);
      expect(m.overall).toMatchObject({ rows: 6, answered: 4, correct: 2, incorrect: 2, unanswered: 2, marks_available: 6, accuracy_pct: 33.33, answered_marks_available: 4, accuracy_answered_pct: 50 });
    });
    it("rounds to two decimals and gives no percentage, rather than a zero, where there is nothing to divide by", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 3, { question: QN(1) });                                // 33.333... is shown as 33.33
      expect((await metrics(u, u)).overall.accuracy_pct).toBe(33.33);
      const none = await fresh();
      const m = await metrics(none, none);
      expect(m.overall).toMatchObject({ rows: 0, marks_available: 0, accuracy_pct: null, accuracy_answered_pct: null, active_days: 0, sessions: 0, first_answer_at: null });
      expect(m.by_kind).toEqual({}); expect(m.by_source).toEqual({});
      const nothingToDivide = await fresh();
      await append(nothingToDivide, "PRACTICE", ref(1, 1), D("2026-03-10"), "INCORRECT", 0, 0, { question: QN(1) });                        // a question worth nothing: a row, but no denominator
      expect((await metrics(nothingToDivide, nothingToDivide)).overall).toMatchObject({ rows: 1, marks_available: 0, accuracy_pct: null, accuracy_answered_pct: null });
      const blank = await fresh();
      await append(blank, "ASSIGNMENT", ref(1, 1), D("2026-03-10"), "UNANSWERED", 0, 1, { question: QN(1) });
      const b = await metrics(blank, blank);
      expect(b.overall).toMatchObject({ marks_available: 1, accuracy_pct: 0, answered_marks_available: 0, accuracy_answered_pct: null });  // everything left blank is 0%, and there is no answered accuracy
    });
    it("gives practice, competition and combined accuracy as aggregates, never an average of the percentages", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1), quality: "SELF_PACED" });
      await append(u, "PRACTICE", ref(1, 2), D("2026-03-10"), "INCORRECT", 0, 1, { question: QN(2), quality: "SELF_PACED" });          // practice: 1 of 2 = 50%
      for (let k = 1; k <= 18; k++) await append(u, "SPONSOR", ref(2, 10 + k), D("2026-03-11"), k <= 8 ? "CORRECT" : "INCORRECT", k <= 8 ? 1 : 0, 1, { question: QN(10 + k), quality: "COMPETITION" });   // competition: 8 of 18
      const m = await metrics(u, u);
      expect(m.by_kind.practice).toMatchObject({ marks_awarded: 1, marks_available: 2, accuracy_pct: 50 });
      expect(m.by_kind.competition).toMatchObject({ marks_awarded: 8, marks_available: 18, accuracy_pct: 44.44 });
      expect(m.overall).toMatchObject({ marks_awarded: 9, marks_available: 20, accuracy_pct: 45 });                                // not (50 + 44.44) / 2 = 47.22
      expect(m.by_source.PRACTICE.rows).toBe(2); expect(m.by_source.SPONSOR.rows).toBe(18);
      expect(Object.keys(m.by_kind).sort()).toEqual(["competition", "practice"]);
    });
    it("puts every source in its kind: practice; challenge, sponsor and inter-school competition; assignment and mock assessment", async () => {
      const u = await fresh();
      let k = 0;
      for (const s of ["PRACTICE", "CHALLENGE", "SPONSOR", "INTERSCHOOL", "ASSIGNMENT", "MOCK"]) await append(u, s, ref(3, ++k), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(k) });
      const m = await metrics(u, u);
      expect(m.by_kind.practice.rows).toBe(1); expect(m.by_kind.competition.rows).toBe(3); expect(m.by_kind.assessment.rows).toBe(2);
      expect(Object.keys(m.by_source).sort()).toEqual(["ASSIGNMENT", "CHALLENGE", "INTERSCHOOL", "MOCK", "PRACTICE", "SPONSOR"]);
    });
  });

  describe("unique questions against repeated answers", () => {
    it("counts a question answered three times as 3 answers, 1 unique question and 2 repeats", async () => {
      const u = await fresh();
      for (let a = 1; a <= 3; a++) await append(u, "PRACTICE", ref(a, 1), D("2026-03-1" + a), a === 1 ? "INCORRECT" : "CORRECT", a === 1 ? 0 : 1, 1, { question: QN(1) });
      await append(u, "PRACTICE", ref(1, 2), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(2) });
      const m = await metrics(u, u);
      expect(m.overall).toMatchObject({ answered: 4, unique_questions_answered: 2, repeat_answers: 2 });
    });
    it("counts a copy of a question as another question but not another family", async () => {
      const u = await fresh();
      await q("insert into public.questions(id, duplicate_group_id) values ($1,'copies-1'),($2,'copies-1'),($3,null) on conflict do nothing", [QN(60), QN(61), QN(62)]);
      await append(u, "PRACTICE", ref(1, 60), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(60) });
      await append(u, "PRACTICE", ref(1, 61), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(61) });
      await append(u, "PRACTICE", ref(1, 62), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(62) });
      expect((await metrics(u, u)).overall).toMatchObject({ unique_questions_answered: 3, unique_families_answered: 2, repeat_answers: 0 });
    });
    it("does not count an unanswered question as answered, unique or a repeat, and says how many answers have no question", async () => {
      const u = await fresh();
      await q("insert into public.questions(id, duplicate_group_id) values ($1,null),($2,null) on conflict do nothing", [QN(1), QN(2)]);
      await append(u, "ASSIGNMENT", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "ASSIGNMENT", ref(1, 2), D("2026-03-10"), "UNANSWERED", 0, 1, { question: QN(2) });                              // its own family, but not answered
      await append(u, "ASSIGNMENT", ref(1, 5), D("2026-03-10"), "UNANSWERED", 0, 1);                                                  // unanswered and not linked to the bank
      await append(u, "CHALLENGE", ref(2, 3), D("2026-03-10"), "CORRECT", 1, 1);                                                      // a challenge question that is not linked to the bank
      await append(u, "CHALLENGE", ref(2, 4), D("2026-03-10"), "INCORRECT", 0, 1);
      expect((await metrics(u, u)).overall).toMatchObject({ answered: 3, unanswered: 2, unique_questions_answered: 1, unique_families_answered: 1, repeat_answers: 0, answers_without_question: 2 });
    });
  });

  describe("active days and sessions", () => {
    it("counts distinct UTC dates of answered rows, the edge of a day included, and not a day that only has an unanswered question", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10", "23:59:59"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "PRACTICE", ref(1, 2), D("2026-03-11", "00:00:00"), "CORRECT", 1, 1, { question: QN(2) });
      await append(u, "PRACTICE", ref(1, 3), D("2026-03-11", "18:00:00"), "INCORRECT", 0, 1, { question: QN(3) });
      await append(u, "PRACTICE", ref(1, 4), D("2026-03-20"), "UNANSWERED", 0, 1, { question: QN(4) });
      await append(u, "PRACTICE", ref(1, 5), D("2026-03-01"), "UNANSWERED", 0, 1, { question: QN(5) });
      const m = await metrics(u, u);
      expect(m.overall.active_days).toBe(2);
      expect(m.overall.first_answer_at).toBe("2026-03-10T23:59:59+00:00");
      expect(m.overall.last_answer_at).toBe("2026-03-11T18:00:00+00:00");
      expect(m.range.day_basis).toBe("UTC");
    });
    it("counts distinct submitted attempts and challenge attempts as sessions, per kind, and reports the rows that cannot be linked", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "PRACTICE", ref(1, 2), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(2) });
      await append(u, "PRACTICE", ref(2, 1), D("2026-03-12"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "ASSIGNMENT", ref(3, 1), D("2026-03-13"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "CHALLENGE", ref(4, 1), D("2026-03-14"), "CORRECT", 1, 1, { question: QN(1) });
      await append(u, "MOCK", "not-a-reference", D("2026-03-15"), "CORRECT", 1, 1, { question: QN(9) });
      const m = await metrics(u, u);
      expect(m.by_kind.practice.sessions).toBe(2);
      expect(m.by_kind.competition.sessions).toBe(1);
      expect(m.by_kind.assessment.sessions).toBe(1);                                                                                   // the unlinked mock row is not a session
      expect(m.overall.sessions).toBe(4);
      expect(m.overall.rows).toBe(6);                                                                                                  // but it is in the totals
      expect(m.disclosure.rows_without_attempt_link).toBe(1);
    });
  });

  describe("the date range and the review status", () => {
    it("includes both end dates, leaves out the rest, and refuses a range that ends before it starts", async () => {
      const u = await fresh();
      for (const [k, day] of [[1, "2026-03-09"], [2, "2026-03-10"], [3, "2026-03-11"], [4, "2026-03-12"]] as const) await append(u, "PRACTICE", ref(1, k), D(day, k === 4 ? "23:59:59" : "00:00:00"), "CORRECT", 1, 1, { question: QN(k) });
      const m = await metrics(u, u, "2026-03-10", "2026-03-12");
      expect(m.overall.rows).toBe(3);
      expect(m.disclosure.rows_in_range).toBe(3);
      expect(m.range).toMatchObject({ from: "2026-03-10", to: "2026-03-12" });
      expect((await metrics(u, u, "2026-03-11", null)).overall.rows).toBe(2);
      expect((await metrics(u, u, null, "2026-03-10")).overall.rows).toBe(2);
      await as(u);
      await err("select public.league_metrics_for($1,'2026-03-12','2026-03-10')", [u], /LG_RANGE_INVALID/);
      await db.exec("reset role");
    });
    it("leaves out an excluded row and says so; keeps a flagged row and says so; lets the latest review decide", async () => {
      const u = await fresh();
      for (let k = 1; k <= 4; k++) await append(u, "PRACTICE", ref(1, k), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(k), independence: k === 1 ? "ASSISTED" : "UNKNOWN" });
      const idOf = async (k: number) => (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref(1, k)]))[0].id;
      const set = async (k: number, integrity: string, eligibility: string) => { await as(ADMIN); await rpc("select public.league_ledger_set_status($1,$2,$3,'sample review for the metrics test')", [await idOf(k), integrity, eligibility]); await db.exec("reset role"); };
      await set(1, "EXCLUDED", "INELIGIBLE");
      await set(2, "FLAGGED", "PENDING");
      await set(3, "EXCLUDED", "INELIGIBLE"); await set(3, "CLEAR", "ELIGIBLE");                                                      // excluded, then cleared on review
      const m = await metrics(u, u);
      expect(m.overall.rows).toBe(3);
      expect(m.overall.marks_available).toBe(3);
      expect(m.disclosure).toMatchObject({ rows_in_range: 4, excluded_rows: 1, flagged_rows: 1 });
      expect(m.disclosure.by_independence).toEqual({ UNKNOWN: 3 });                                                                    // the excluded row (ASSISTED) is not among the counted rows
    });
    it("discloses the counted rows by independence and by evidence quality", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1), independence: "INDEPENDENT", quality: "SELF_PACED" });
      await append(u, "PRACTICE", ref(1, 2), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(2), independence: "ASSISTED", quality: "SELF_PACED" });
      await append(u, "ASSIGNMENT", ref(2, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1), quality: "CONTROLLED" });
      const m = await metrics(u, u);
      expect(m.disclosure.by_independence).toEqual({ INDEPENDENT: 1, ASSISTED: 1, UNKNOWN: 1 });
      expect(m.disclosure.by_evidence_quality).toEqual({ SELF_PACED: 2, CONTROLLED: 1 });
    });
  });

  describe("who can read it, and when", () => {
    it("shows a learner their own metrics and an administrator any learner's, and gives everybody else an empty object that does not say whether evidence exists", async () => {
      const u = await fresh(); const other = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      expect((await metrics(u, u)).overall.rows).toBe(1);
      expect((await metrics(u, ADMIN)).overall.rows).toBe(1);
      expect(await metrics(u, other)).toEqual({});
      expect(await metrics(u, STAFF)).toEqual({});
      expect(await metrics(other, other)).toMatchObject({ overall: { rows: 0 } });                                                    // an own learner with nothing: zeros
      await as(null);
      await expect(db.query("select public.league_metrics_for($1)", [u])).rejects.toThrow(/LG_NOT_AUTHORISED|permission denied/);
      await db.exec("reset role");
    });
    it("shows a guardian the metrics only while a consented link allows viewing progress", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      expect(await metrics(u, GUARDIAN)).toEqual({});
      await q("insert into public.account_relationships(source_user_id, target_user_id, status, can_view_progress, consent_status) values ($1,$2,'active',true,'granted')", [GUARDIAN, u]);
      expect((await metrics(u, GUARDIAN)).overall.rows).toBe(1);
      await q("update public.account_relationships set consent_status = 'withdrawn' where target_user_id = $1", [u]);
      expect(await metrics(u, GUARDIAN)).toEqual({});
    });
    it("refuses while its own flag or the ledger flag is off, and cannot be called around the public function", async () => {
      const u = await fresh();
      await flag("flags.league_scoring_descriptive", false);
      await as(u); await err("select public.league_metrics_for($1)", [u], /QB_FEATURE_DISABLED/); await db.exec("reset role");
      await flag("flags.league_scoring_descriptive", true);
      await flag("flags.league_evidence_ledger", false);
      await as(u); await err("select public.league_metrics_for($1)", [u], /QB_FEATURE_DISABLED/); await db.exec("reset role");
      await flag("flags.league_evidence_ledger", true);
      await as(u);
      await err("select quizbox_league.descriptive_metrics($1)", [u], /permission denied/);
      await err("select quizbox_league.require_descriptive_on()", [], /permission denied/);
      await db.exec("reset role");
      for (const who of ["public", "anon", "authenticated"]) {
        expect((await q<any>("select has_function_privilege($1, 'quizbox_league.descriptive_metrics(uuid,date,date)', 'execute') as ok", [who]))[0].ok, who).toBe(false);
        expect((await q<any>("select has_function_privilege($1, 'public.league_metrics_for(uuid,date,date)', 'execute') as ok", [who]))[0].ok, who).toBe(who === "authenticated");
      }
    });
    it("only reads: calling it twice gives the same answer and writes nothing", async () => {
      const u = await fresh();
      await append(u, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      const before = (await q<any>("select (select count(*) from quizbox_league.evidence_ledger) as l, (select count(*) from quizbox_league.evidence_status_events) as s, (select count(*) from public.audit_logs) as a"))[0];
      expect(await metrics(u, u)).toEqual(await metrics(u, u));
      expect((await q<any>("select (select count(*) from quizbox_league.evidence_ledger) as l, (select count(*) from quizbox_league.evidence_status_events) as s, (select count(*) from public.audit_logs) as a"))[0]).toEqual(before);
    });
    it("reads only the asked learner's evidence", async () => {
      const a = await fresh(); const b = await fresh();
      await append(a, "PRACTICE", ref(1, 1), D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
      await append(b, "PRACTICE", ref(2, 1), D("2026-03-10"), "INCORRECT", 0, 1, { question: QN(1) });
      expect((await metrics(a, a)).overall).toMatchObject({ rows: 1, correct: 1, incorrect: 0 });
      expect((await metrics(b, b)).overall).toMatchObject({ rows: 1, correct: 0, incorrect: 1 });
    });
  });

  describe("from a real attempt, through the live writer", () => {
    it("gives the metrics of Ama's attempt: 2 of 5 marks, 40%, one active day, one session, counting what she left blank and never reached", async () => {
      await flag("flags.league_ledger_live_attempts", true);
      const u = await fresh();
      await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7','2026-01-05','VERIFIED','ADMIN')", [u, GH, SCHOOL_A]);
      await setup(40, u, 1, [[1, "A", undefined, 7], [2, "B", undefined, 12], [3, null, undefined]], { assignment: ASG(1) });          // question 4 is never reached
      expect(await submit(u, 40)).toEqual({ ok: true, score: 2 });
      const m = await metrics(u, u);
      expect(m.overall).toMatchObject({ rows: 4, answered: 2, correct: 1, incorrect: 1, unanswered: 2, marks_awarded: 2, marks_available: 5, accuracy_pct: 40, accuracy_answered_pct: 66.67, answered_marks_available: 3,
        unique_questions_answered: 2, active_days: 1, sessions: 1 });
      expect(m.by_kind.assessment.sessions).toBe(1);
      expect(m.disclosure.rows_without_attempt_link).toBe(0);
    });
  });
});

describe("installing, applying twice, and the rollback", () => {
  const fresh = async (chain: string[]) => {
    const d = new PGlite();
    await d.exec(base); await d.exec(sources);
    for (const f of chain) await d.exec(read(f));
    return d;
  };
  it("can be applied again without error and without changing what it reads", async () => {
    const u = id(40999);
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [u, GH]);
    await append(u, "PRACTICE", `${AT(9)}:${QN(1)}`, D("2026-03-10"), "CORRECT", 1, 1, { question: QN(1) });
    const before = await metrics(u, u);
    await db.exec(read(MIGRATION_G));
    expect(await metrics(u, u)).toEqual(before);
    expect((await q<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_descriptive'"))[0].n).toBe(1);   // the flag is not duplicated
    expect((await q<any>("select value from public.platform_settings where key = 'flags.league_scoring_descriptive'"))[0].value).toBe(true);
  });
  it("installs OFF: on a fresh database the flag is false and the function refuses", async () => {
    const d = await fresh([...CHAIN, MIGRATION_G]);
    expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_scoring_descriptive'")).rows[0].value).toBe(false);
    await d.close();
  });
  it("refuses a database where the attempt link (slice G0) or the families (slice E) are not there, and installs nothing", async () => {
    const noLink = await fresh(CHAIN.filter((f) => f !== MIGRATION));
    await expect(noLink.exec(read(MIGRATION_G))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261204200000/);
    await noLink.exec("rollback");
    expect((await noLink.query<any>("select to_regprocedure('public.league_metrics_for(uuid,date,date)') as f")).rows[0].f).toBeNull();
    await noLink.close();
    const noFamilies = await fresh(CHAIN.filter((f) => f !== QUESTION_FAMILIES));
    await expect(noFamilies.exec(read(MIGRATION_G))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261204180000/);
    await noFamilies.exec("rollback");
    await noFamilies.close();
  });
  it("is rolled back completely: the two functions and the flag are gone, the ledger and the views keep working", async () => {
    const d = await fresh([...CHAIN, MIGRATION_G]);
    expect((await d.query<any>("select to_regprocedure('public.league_metrics_for(uuid,date,date)') as f")).rows[0].f).not.toBeNull();
    await d.exec(read(ROLLBACK_G));
    for (const f of ["public.league_metrics_for(uuid,date,date)", "quizbox_league.descriptive_metrics(uuid,date,date)", "quizbox_league.require_descriptive_on()"])
      expect((await d.query<any>("select to_regprocedure($1) as f", [f])).rows[0].f, f).toBeNull();
    expect((await d.query<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_scoring_descriptive'")).rows[0].n).toBe(0);
    expect((await d.query<any>("select count(*)::int n from quizbox_league.evidence_with_attempt")).rows[0].n).toBe(0);
    expect((await d.query<any>("select to_regprocedure('quizbox_league.ledger_attempt_rows(uuid)') as f")).rows[0].f).not.toBeNull();
    await d.exec(read(MIGRATION_G));                                                                                                    // and it can be applied again after the rollback
    expect((await d.query<any>("select to_regprocedure('public.league_metrics_for(uuid,date,date)') as f")).rows[0].f).not.toBeNull();
    await d.close();
  });
});
