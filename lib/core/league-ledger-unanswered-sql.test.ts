import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 03 prerequisite (slice G0): a question nobody answered is evidence of 0 (owner decision OD-17). The Phase 01 migrations, the ledger (slice A), the adapters (slice B), the live writers
// (slices C and D), the independence capture (slice F) and this migration are applied unchanged on isolated PostgreSQL.
// public.assessments, assessment_questions, assignments, attempts, responses and the challenge tables are STAND-INS with only the columns the migrations read; qb_submit_attempt follows the REAL function's order
// (grade the answered rows, leave the unanswered ones untouched, set submitted_at and the score, then the status) and qb_complete_attempt stands in for the budget wrapper. The REAL functions and tables are NOT
// exercised here: before turning the live writer on, run the owner's attempt-map check on Preview and compare attempts.unrecorded_questions in league_ledger_reconcile() with the unanswered rows this writes.
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const LIVE_CHALLENGE = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const LIVE_ATTEMPTS = "supabase/migrations/20261204170000_league_ledger_live_attempts.sql";
const REVISIONS = "supabase/migrations/20261204190000_league_response_revisions.sql";
const MIGRATION = "supabase/migrations/20261204200000_league_ledger_unanswered.sql";
const ROLLBACK = "supabase/rollback/league_ledger_unanswered.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, REVISIONS];

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n), NODE = (n: number) => id(9200 + n), QV1 = id(9101), QV2 = id(9102);
const AS = (n: number) => id(7500 + n), ASG = (n: number) => id(7600 + n), AT = (n: number) => id(7700 + n), R = (attempt: number, qn: number) => id(8000 + attempt * 10 + qn);
const ALLOC = id(7800), SNAP = id(7900);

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
  create table public.questions(id uuid primary key, curriculum_node_id uuid);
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
const ddl = async (sql: string) => { await db.exec("reset role"); await db.exec(sql); };
const flag = async (key: string, on: boolean) => { await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };
const enrolment = (learner: string, school: string, level: string, from: string) => q(
  `insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,$4,$5,'VERIFIED','ADMIN')`, [learner, GH, school, level, from]);
const ledger = async (where = "true") => q<any>(`select * from quizbox_league.evidence_ledger where ${where} order by source, source_ref`);
const failures = async (source?: string) => q<any>("select * from quizbox_league.ledger_live_failures where ($1::text is null or source = $1) order by id", [source ?? null]);
const attemptRow = async (attempt: number) => (await q<any>("select status::text as status, score from public.attempts where id=$1", [AT(attempt)]))[0];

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
  for (let n = 1; n <= 4; n++) await q("insert into public.questions values ($1,$2)", [Q(n), n === 4 ? null : NODE(n)]);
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
  for (const f of [...CHAIN, MIGRATION]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await enrolment(U(1), SCHOOL_A, "B7", "2026-01-05");
  await seed();
  await flag("flags.league_hierarchy", true);
}, 60_000);
afterAll(async () => { await db.close(); });

const rowsOf = (attempt: number) => q<any>("select * from quizbox_league.ledger_attempt_rows($1) order by source_ref", [AT(attempt)]);
const pair = (attempt: number, qn: number) => `${AT(attempt)}:${Q(qn)}`;
const row = (rows: any[], ref: string) => rows.find((r) => r.source_ref === ref);
const submittedAt = async (attempt: number) => (await q<any>("select submitted_at from public.attempts where id=$1", [AT(attempt)]))[0].submitted_at as Date;
// An attempt that is already submitted, with its answers graded by hand, for the shapes the submission would not make.
const submittedBy = async (attempt: number, learner: string, assessment: number, answers: Answer[], at: string | null) => {
  await setup(attempt, learner, assessment, answers, { status: "submitted" });
  await q("update public.attempts set submitted_at=$2 where id=$1", [AT(attempt), at]);
};

describe("the reader: an unanswered question is evidence of 0", () => {
  it("gives a blank answer and a question with no row at all, each as UNANSWERED with 0 of its marks, next to the graded answers", async () => {
    await setup(1, U(1), 1, [[1, "A", undefined, 7], [2, "B", undefined], [3, null, undefined]], { assignment: ASG(1) });       // question 4 has no response row
    expect(await submit(U(1), 1)).toEqual({ ok: true, score: 2 });
    const rows = await rowsOf(1);
    expect(rows).toHaveLength(4);
    expect(row(rows, R(1, 1))).toMatchObject({ outcome: "CORRECT", marks_awarded: "2", marks_available: "2", skip_reason: null });
    expect(row(rows, R(1, 2))).toMatchObject({ outcome: "INCORRECT", marks_awarded: "0", marks_available: "1", skip_reason: null });
    expect(row(rows, R(1, 3))).toMatchObject({ learner_user_id: U(1), source: "ASSIGNMENT", outcome: "UNANSWERED", marks_awarded: "0", marks_available: "1", question_id: Q(3), curriculum_node_id: NODE(3),
      response_seconds: null, independence: "UNKNOWN", evidence_quality: "CONTROLLED", skip_reason: null });
    expect(row(rows, pair(1, 4))).toMatchObject({ learner_user_id: U(1), source: "ASSIGNMENT", outcome: "UNANSWERED", marks_awarded: "0", marks_available: "1", question_id: Q(4), question_version_id: null,
      curriculum_node_id: null, response_seconds: null, independence: "UNKNOWN", evidence_quality: "CONTROLLED", skip_reason: null });
    expect(new Date(row(rows, pair(1, 4)).occurred_at).getTime()).toBe(new Date(await submittedAt(1)).getTime());          // the time the attempt was submitted
  });
  it("makes the denominator complete: the marks available of an attempt add up to what its assessment was worth, whatever was answered", async () => {
    const rows = await rowsOf(1);
    expect(rows.reduce((s, r) => s + Number(r.marks_available), 0)).toBe(5);                                                  // 2 + 1 + 1 + 1
    expect(rows.reduce((s, r) => s + Number(r.marks_awarded), 0)).toBe(2);                                                    // the attempt's own score
    expect(rows.map((r) => r.question_id).sort()).toEqual([Q(1), Q(2), Q(3), Q(4)].sort());                                  // every question exactly once
  });
  it("gives a question the learner never reached its question version and curriculum node, like an answered one", async () => {
    await setup(2, U(1), 1, [[2, "A", undefined]], { assignment: ASG(1) });                                                     // question 1 (2 marks, version 2) is not answered
    await submit(U(1), 2);
    expect(row(await rowsOf(2), pair(2, 1))).toMatchObject({ outcome: "UNANSWERED", marks_available: "2", question_version_id: QV2, curriculum_node_id: NODE(1) });
  });
  it("applies to every kind of submitted attempt and keeps its source and quality: practice, mock, sponsor, scheduled assignment", async () => {
    await setup(3, U(2), 3, [[1, "A", undefined]]);
    await setup(4, U(1), 4, [[1, "A", undefined]]);
    await setup(5, U(1), 5, [[1, "B", undefined]]);
    await setup(6, U(1), 6, [[1, "A", undefined]], { allocation: ALLOC });
    for (const [a, who] of [[3, 2], [4, 1], [5, 1], [6, 1]] as const) await submit(U(who), a);
    const expected: [number, string, string][] = [[3, "PRACTICE", "SELF_PACED"], [4, "MOCK", "SELF_PACED"], [5, "SPONSOR", "COMPETITION"], [6, "ASSIGNMENT", "UNKNOWN"]];
    for (const [a, source, quality] of expected) {
      const rows = await rowsOf(a);
      expect(rows, `attempt ${a}`).toHaveLength(4);
      expect(rows.filter((r) => r.outcome === "UNANSWERED"), `attempt ${a}`).toHaveLength(3);
      for (const r of rows) expect(r).toMatchObject({ source, evidence_quality: quality, skip_reason: null });
    }
  });
  it("reads every shape of answer: a blank text, a blank value, a JSON null value are unanswered; an answer present but never graded is skipped as NOT_GRADED, not turned into a zero", async () => {
    await submittedBy(7, U(1), 3, [[2, null, null], [3, "", undefined], [4, "A", undefined], [1, "A", undefined]], "2026-03-10T10:30:00Z");
    await q("update public.responses set is_correct = true, marks_awarded = 1 where id=$1", [R(7, 1)]);
    const rows = await rowsOf(7);
    expect(rows).toHaveLength(4);                                                                                             // one per question, no extra row for a question that has a response
    expect(row(rows, R(7, 1))).toMatchObject({ outcome: "CORRECT", skip_reason: null });
    expect(row(rows, R(7, 2))).toMatchObject({ outcome: "UNANSWERED", marks_awarded: "0", skip_reason: null });                // selected_value is a JSON null
    expect(row(rows, R(7, 3))).toMatchObject({ outcome: "UNANSWERED", marks_awarded: "0", skip_reason: null });                // an empty string
    expect(row(rows, R(7, 4))).toMatchObject({ skip_reason: "NOT_GRADED" });
  });
  it("labels the independence of an unanswered question UNKNOWN even while the capture is on: nothing was observed", async () => {
    await flag("flags.league_response_revisions", true);
    await q("select pg_sleep(0.03)");
    await setup(12, U(1), 3, [[1, "A", undefined], [2, null, undefined]]);
    await q("update public.responses set answered_at = now() where attempt_id=$1", [AT(12)]);                                    // answered now, inside the window
    await q("select pg_sleep(0.03)");
    await submit(U(1), 12);
    const rows = await rowsOf(12);
    expect(row(rows, R(12, 1)).independence).toBe("INDEPENDENT");                                                               // answered inside the capture window
    expect(row(rows, R(12, 2)).independence).toBe("UNKNOWN");                                                                   // blank answer
    expect(row(rows, pair(12, 3)).independence).toBe("UNKNOWN");                                                                // never reached
    await flag("flags.league_response_revisions", false);
  });
  it("still labels an answer that was changed after it was graded ASSISTED, next to an untouched one", async () => {
    await flag("flags.league_response_revisions", true);
    await q("select pg_sleep(0.03)");
    await submittedBy(13, U(1), 3, [[1, "A", undefined], [2, "A", undefined]], "2026-03-10T10:30:00Z");
    await q("update public.responses set answered_at = now(), is_correct = true, marks_awarded = 1 where attempt_id=$1", [AT(13)]);
    await q("select pg_sleep(0.03)");
    await q("update public.responses set selected_answer = 'C' where id=$1", [R(13, 1)]);                                        // changed after grading: a revision is kept
    const rows = await rowsOf(13);
    expect(row(rows, R(13, 1))).toMatchObject({ outcome: "CORRECT", independence: "ASSISTED" });
    expect(row(rows, R(13, 2))).toMatchObject({ outcome: "CORRECT", independence: "INDEPENDENT" });
    await flag("flags.league_response_revisions", false);
  });
  it("does not mistake a blank answer for inconsistent marks, whatever marks its row carries", async () => {
    await submittedBy(14, U(1), 3, [[1, "", undefined]], "2026-03-10T10:30:00Z");
    await q("update public.responses set marks_awarded = 99 where id=$1", [R(14, 1)]);                                           // far above the 1 mark available, but the answer is blank
    expect(row(await rowsOf(14), R(14, 1))).toMatchObject({ outcome: "UNANSWERED", marks_awarded: "0", marks_available: "1", skip_reason: null });
  });
  it("does not read an attempt that was not submitted, neither its answers nor its missing questions", async () => {
    await setup(8, U(1), 1, [[1, "A", undefined]], { assignment: ASG(1) });
    expect(await rowsOf(8)).toHaveLength(0);
  });
  it("never guesses the kind: every row of an attempt that is none of the known kinds is skipped as UNCLASSIFIED, the missing questions too", async () => {
    await setup(9, U(1), 7, [[1, "A", undefined]]);
    await submit(U(1), 9);
    const rows = await rowsOf(9);
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toMatchObject({ source: "UNCLASSIFIED", skip_reason: "UNCLASSIFIED" });
  });
  it("skips, and says why, the missing questions of a submitted attempt that has no submit time (it has no time to give them)", async () => {
    await submittedBy(10, U(1), 3, [[1, "A", undefined]], null);
    await q("update public.responses set is_correct = true, marks_awarded = 1 where id=$1", [R(10, 1)]);
    const rows = await rowsOf(10);
    expect(row(rows, R(10, 1))).toMatchObject({ outcome: "CORRECT", skip_reason: null });                                      // an answer has its own time
    for (const qn of [2, 3, 4]) expect(row(rows, pair(10, qn))).toMatchObject({ outcome: "UNANSWERED", skip_reason: "NO_TIME" });
  });
  it("takes the attempt's submit time for an answer that has no time of its own, and skips an answer that has no time at all", async () => {
    await q("update public.responses set answered_at = null where id=$1", [R(7, 3)]);
    expect(new Date(row(await rowsOf(7), R(7, 3)).occurred_at).toISOString()).toBe("2026-03-10T10:30:00.000Z");
    await q("update public.responses set answered_at = null where id=$1", [R(10, 1)]);
    expect(row(await rowsOf(10), R(10, 1))).toMatchObject({ skip_reason: "NO_TIME" });                                          // no answer time and no submit time
    await q("update public.responses set answered_at = '2026-03-10T10:00:00Z' where id in ($1,$2)", [R(7, 3), R(10, 1)]);
  });
  it("takes the marks from the snapshot, then from the assignment's list, then 1, and lists a question once even if the assessment holds it twice", async () => {
    await q("insert into public.assessments values ($1,'ASSIGNMENT',null)", [AS(8)]);
    await q("insert into public.assessment_questions(assessment_id, question_id, marks_snapshot) values ($1,$2,null),($1,$2,null),($1,$3,4),($1,$4,null)", [AS(8), Q(1), Q(2), Q(3)]);
    await q("insert into public.assignments values ($1,$2,'ASSESSMENT')", [ASG(8), AS(8)]);
    await q("insert into public.assignment_question_versions(assignment_id, question_id, question_version, marks) values ($1,$2,null,3)", [ASG(8), Q(1)]);
    await setup(11, U(1), 8, [], { assignment: ASG(8) });
    await submit(U(1), 11);
    const rows = await rowsOf(11);
    expect(rows).toHaveLength(3);
    expect(row(rows, pair(11, 1))).toMatchObject({ marks_available: "3" });                                                    // the assignment's list
    expect(row(rows, pair(11, 2))).toMatchObject({ marks_available: "4" });                                                    // the snapshot
    expect(row(rows, pair(11, 3))).toMatchObject({ marks_available: "1" });                                                    // nothing says: 1
  });
  it("is read-only, stable and not callable from a browser", async () => {
    expect(await rowsOf(1)).toEqual(await rowsOf(1));
    await as(U(1));
    await err("select * from quizbox_league.ledger_attempt_rows($1)", [AT(1)], /permission denied/);
    await err("select * from quizbox_league.ledger_challenge_rows(null)", [], /permission denied/);
    await err("select * from quizbox_league.ledger_source_rows()", [], /permission denied/);
    await db.exec("reset role");
    for (const who of ["public", "anon", "authenticated"])                                                                       // the grants themselves, not only the closed schema
      for (const f of ["ledger_attempt_rows(uuid)", "ledger_challenge_rows(uuid)", "ledger_source_rows()"])
        expect((await q<any>("select has_function_privilege($1, $2, 'execute') as ok", [who, `quizbox_league.${f}`]))[0].ok, `${who} ${f}`).toBe(false);
  });
});

describe("challenges: one rule, written once", () => {
  const challenge = async (n: number, learner: string, answers: [number, number | null, boolean][], opts: { submitted?: boolean; expired?: boolean } = {}) => {
    await q("insert into public.challenge_attempts(id, user_id, submitted_at, score, expired) values ($1,$2,$3,0,$4)", [id(9600 + n), learner, opts.submitted === false ? null : "2026-03-11T10:00:00Z", opts.expired ?? false]);
    for (const [qn, chosen, ok] of answers) {
      await q("insert into public.challenge_questions values ($1,$2) on conflict do nothing", [id(9700 + qn), Q(qn)]);
      await q("insert into public.challenge_responses values ($1,$2,$3,$4)", [id(9600 + n), id(9700 + qn), chosen, ok]);
    }
  };
  it("writes a challenge question with no chosen option as UNANSWERED, 0 of 1, in the one-attempt reader and in the full reader, which agree", async () => {
    await challenge(1, U(2), [[1, 0, true], [2, 1, false], [3, null, false]]);
    await challenge(2, U(2), [[1, 0, true]], { submitted: false });                                                              // not submitted: not evidence
    await challenge(3, U(2), [[1, 0, true]], { expired: true });
    const one = await q<any>("select * from quizbox_league.ledger_challenge_rows($1) order by source_ref", [id(9601)]);
    expect(one.map((r) => [r.outcome, r.marks_awarded, r.marks_available, r.skip_reason])).toEqual([["CORRECT", "1", "1", null], ["INCORRECT", "0", "1", null], ["UNANSWERED", "0", "1", null]]);
    const all = await q<any>("select * from quizbox_league.ledger_challenge_rows() order by source_ref");
    expect(all).toEqual(one);
    const src = await q<any>("select * from quizbox_league.ledger_source_rows() where source = 'CHALLENGE' order by source_ref");
    expect(src).toEqual(one);
  });
  it("keeps the whole source reader exactly the two readers joined, with no row twice", async () => {
    const src = await q<any>("select source, source_ref from quizbox_league.ledger_source_rows()");
    expect(new Set(src.map((r) => `${r.source}|${r.source_ref}`)).size).toBe(src.length);
    const a = (await q<any>("select count(*)::int n from quizbox_league.ledger_attempt_rows(null)"))[0].n;
    const c = (await q<any>("select count(*)::int n from quizbox_league.ledger_challenge_rows(null)"))[0].n;
    expect(src.length).toBe(a + c);
  });
});

describe("the live writers write the unanswered rows too", () => {
  it("writes an attempt's unanswered questions when it is submitted, and the ledger holds a complete denominator", async () => {
    await flag("flags.league_evidence_ledger", true); await flag("flags.league_ledger_live_attempts", true); await flag("flags.league_ledger_live", true);
    await setup(20, U(1), 1, [[1, "A", undefined], [3, null, undefined]], { assignment: ASG(1) });
    expect(await submit(U(1), 20)).toMatchObject({ ok: true });
    const rows = await ledger(`learner_user_id='${U(1)}' and (source_ref like '${AT(20)}:%' or source_ref in ('${R(20, 1)}','${R(20, 3)}'))`);
    expect(rows).toHaveLength(4);
    expect(rows.map((r: any) => r.outcome).sort()).toEqual(["CORRECT", "UNANSWERED", "UNANSWERED", "UNANSWERED"]);
    expect(rows.reduce((s: number, r: any) => s + Number(r.marks_available), 0)).toBe(5);
    expect(rows.reduce((s: number, r: any) => s + Number(r.marks_awarded), 0)).toBe(2);
    expect(rows.find((r: any) => r.source_ref === pair(20, 2))).toMatchObject({ source: "ASSIGNMENT", outcome: "UNANSWERED", marks_awarded: "0", marks_available: "1", question_id: Q(2), level_code: "B7", independence: "UNKNOWN" });
    expect(await failures("ATTEMPT")).toHaveLength(0);
  });
  it("writes them once: a repeat of the submission, and a second look at the same attempt, add nothing", async () => {
    const before = (await ledger()).length;
    expect(await submit(U(1), 20)).toMatchObject({ already_submitted: true });
    await q("update public.attempts set status = 'in_progress' where id=$1", [AT(20)]);
    await q("update public.attempts set status = 'submitted' where id=$1", [AT(20)]);
    expect((await ledger()).length).toBe(before);
    expect(await failures("ATTEMPT")).toHaveLength(0);
  });
  it("does the same for a challenge: the question with no chosen option is written as UNANSWERED", async () => {
    await q("insert into public.challenge_attempts(id, user_id, submitted_at, score) values ($1,$2,null,0)", [id(9650), U(2)]);
    await q("insert into public.challenge_questions values ($1,$2),($3,$4) on conflict do nothing", [id(9701), Q(1), id(9702), Q(2)]);
    await q("insert into public.challenge_responses values ($1,$2,0,true),($1,$3,null,false)", [id(9650), id(9701), id(9702)]);
    await q("update public.challenge_attempts set submitted_at = now() where id=$1", [id(9650)]);
    const rows = await ledger(`source='CHALLENGE' and source_ref like '${id(9650)}:%'`);
    expect(rows.map((r: any) => [r.outcome, r.marks_awarded, r.marks_available]).sort()).toEqual([["CORRECT", "1", "1"], ["UNANSWERED", "0", "1"]]);
    expect(await failures("CHALLENGE")).toHaveLength(0);
  });
  it("still never stops or slows a submission: a failure is logged and the attempt is submitted as before", async () => {
    await ddl("alter table quizbox_league.evidence_ledger add constraint boom check (outcome <> 'UNANSWERED') not valid");
    await setup(21, U(1), 1, [[1, "A", undefined]], { assignment: ASG(1) });
    expect(await submit(U(1), 21)).toEqual({ ok: true, score: 2 });
    expect(await attemptRow(21)).toEqual({ status: "submitted", score: "2" });
    expect((await failures("ATTEMPT")).map((f: any) => f.source_ref)).toEqual([AT(21)]);
    expect(await ledger(`source_ref like '${AT(21)}:%' or source_ref = '${R(21, 1)}'`)).toHaveLength(0);                       // the attempt's rows were rolled back together
    await ddl("alter table quizbox_league.evidence_ledger drop constraint boom; delete from quizbox_league.ledger_live_failures");
  });
});

describe("the backfill, the preview and the reconcile", () => {
  it("adds only the unanswered rows to an attempt whose answered rows an earlier slice already wrote, and reports them in the preview", async () => {
    await flag("flags.league_ledger_live_attempts", false); await flag("flags.league_ledger_live", false);
    await setup(30, U(1), 1, [[1, "A", undefined], [2, "B", undefined]], { assignment: ASG(1) });                                // questions 3 and 4 are unanswered
    await submit(U(1), 30);
    await setup(31, U(1), 3, [[1, "A", undefined], [2, "B", undefined]]);                                                       // answered rows that no slice has written yet
    await submit(U(1), 31);
    for (const r of (await rowsOf(30)).filter((x) => x.outcome !== "UNANSWERED")) {                                              // what slices B and D would have written
      await q("select quizbox_league.ledger_append($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)", [r.learner_user_id, r.source, r.source_ref, r.occurred_at, r.outcome, r.marks_awarded, r.marks_available,
        r.question_id, r.question_version_id, r.curriculum_node_id, r.response_seconds, r.independence, r.evidence_quality]);
    }
    await as(ADMIN);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    await db.exec("reset role");
    const written = Object.values<any>(p.sources).reduce((s, x) => s + x.would_write, 0);
    const unanswered = Object.values<any>(p.sources).reduce((s, x) => s + x.would_write_unanswered, 0);
    expect(p.sources.ASSIGNMENT.would_write_unanswered).toBeGreaterThanOrEqual(2);
    expect(unanswered).toBeGreaterThan(0);
    const expectedUnanswered = (await q<any>(`select count(*)::int n from quizbox_league.ledger_source_rows() s where s.skip_reason is null and s.outcome = 'UNANSWERED'
      and not exists (select 1 from quizbox_league.evidence_ledger l where l.source = s.source and l.source_ref = s.source_ref)`))[0].n;
    expect(unanswered).toBe(expectedUnanswered);                                                                                // only the unanswered rows, not every row still to write
    expect(written).toBeGreaterThan(unanswered);                                                                                // attempt 31 has answered rows to write too
    for (const s of Object.values<any>(p.sources)) expect(s.skipped_unanswered).toBe(0);                                          // nothing is skipped as unanswered any more
    await as(ADMIN);
    const done = await rpc<any>("select public.league_ledger_backfill_apply(true, 5000)");
    await db.exec("reset role");
    expect(done).toEqual({ written, remaining: 0 });
    expect(await ledger(`source_ref in ('${pair(30, 3)}','${pair(30, 4)}')`)).toHaveLength(2);
    await as(ADMIN);
    expect(await rpc("select public.league_ledger_backfill_apply(true, 5000)")).toEqual({ written: 0, remaining: 0 });
    await db.exec("reset role");
  });
  it("reconciles with nothing missing, different or without a source, unanswered rows included", async () => {
    await as(ADMIN);
    const rec = await rpc<any>("select public.league_ledger_reconcile()");
    await db.exec("reset role");
    for (const s of ["ASSIGNMENT", "PRACTICE", "SPONSOR", "MOCK", "CHALLENGE"]) expect(rec[s], s).toMatchObject({ missing_from_ledger: 0, differs_from_source: 0, ledger_without_source: 0 });
    expect(rec.ASSIGNMENT.skipped_by_reason?.UNANSWERED).toBeUndefined();
  });
  it("gives the ledger a complete denominator for every submitted attempt that was written: marks available add up to what the assessment was worth", async () => {
    const t = await q<any>(`select a.id, (select coalesce(sum(marks_snapshot),0) from public.assessment_questions aq where aq.assessment_id = a.assessment_id) as worth,
        (select coalesce(sum(l.marks_available),0) from quizbox_league.evidence_with_attempt l where l.attempt_id = a.id) as ledgered,
        (select count(*) from quizbox_league.evidence_with_attempt l where l.attempt_id = a.id) as n
      from public.attempts a where a.id in ($1,$2,$3)`, [AT(20), AT(30), AT(1)]);
    for (const r of t.filter((x) => Number(x.n) > 0)) expect(Number(r.ledgered)).toBe(Number(r.worth));
    expect(t.filter((x) => Number(x.n) > 0).length).toBeGreaterThanOrEqual(2);
  });
});

describe("the link from a ledger row to its attempt", () => {
  it("finds the attempt, assessment and assignment of an answered row and of an unanswered row without a response", async () => {
    const link = async (ref: string) => (await q<any>("select * from quizbox_league.evidence_with_attempt where source_ref is not null and ledger_id = (select id from quizbox_league.evidence_ledger where source_ref=$1)", [ref]))[0];
    expect(await link(R(20, 1))).toMatchObject({ attempt_id: AT(20), assessment_id: AS(1), assignment_id: ASG(1), challenge_attempt_id: null });
    expect(await link(pair(20, 2))).toMatchObject({ attempt_id: AT(20), assessment_id: AS(1), assignment_id: ASG(1), outcome: "UNANSWERED" });
  });
  it("finds the challenge attempt of a challenge row, and no attempt", async () => {
    const r = (await q<any>("select * from quizbox_league.evidence_with_attempt where source='CHALLENGE' and challenge_attempt_id = $1", [id(9650)]));
    expect(r).toHaveLength(2);
    for (const x of r) expect(x).toMatchObject({ attempt_id: null, assessment_id: null });
  });
  it("reads a reference that is not a response id nor a pair as no link, without an error", async () => {
    await q("select quizbox_league.ledger_append($1,'MOCK','not-a-uuid',now(),'CORRECT',1,1)", [U(1)]);
    await q("select quizbox_league.ledger_append($1,'MOCK',$2,now(),'CORRECT',1,1)", [U(1), id(99999)]);                              // a response id that does not exist
    const r = await q<any>("select source_ref, attempt_id, assessment_id from quizbox_league.evidence_with_attempt where source='MOCK' and source_ref in ('not-a-uuid', $1)", [id(99999)]);
    expect(r).toHaveLength(2);
    for (const x of r) expect(x).toMatchObject({ attempt_id: null, assessment_id: null });
  });
  it("has one row for each ledger row and is not readable from a browser", async () => {
    expect((await q<any>("select count(*)::int n from quizbox_league.evidence_with_attempt"))[0].n).toBe((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger"))[0].n);
    for (const who of [U(1), STAFF, ADMIN, null]) { await as(who); await err("select * from quizbox_league.evidence_with_attempt", [], /permission denied/); }
    await db.exec("reset role");
    for (const who of ["public", "anon", "authenticated"]) expect((await q<any>("select has_table_privilege($1, 'quizbox_league.evidence_with_attempt', 'select') as ok", [who]))[0].ok, who).toBe(false);
  });
});

describe("installing, applying twice, and the rollback", () => {
  const fresh = async (chain: string[], shape = sources) => {
    const d = new PGlite();
    await d.exec(base); await d.exec(shape);
    for (const f of chain) await d.exec(read(f));
    return d;
  };
  it("can be applied again without error and without changing what it reads", async () => {
    const before = await q<any>("select * from quizbox_league.ledger_source_rows() order by source, source_ref");
    await db.exec(read(MIGRATION));
    expect(await q<any>("select * from quizbox_league.ledger_source_rows() order by source, source_ref")).toEqual(before);
  });
  it("refuses a database whose tables lack a column it needs, saying which, and installs nothing", async () => {
    const d = await fresh(CHAIN, sources.replace(", chosen_index smallint", ""));
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*challenge_responses\.chosen_index/);
      await d.exec("rollback");
      expect((await d.query<{ n: number }>("select count(*)::int n from pg_views where viewname='evidence_with_attempt'")).rows[0].n).toBe(0);
    } finally { await d.close(); }
  }, 60_000);
  it("refuses a database where slice F has not been applied", async () => {
    const d = await fresh(CHAIN.slice(0, -1));
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*20261204190000/);
      await d.exec("rollback");
    } finally { await d.close(); }
  }, 60_000);
  it("is rolled back completely: the readers skip unanswered questions again, the view is gone, the ledger keeps what it has", async () => {
    const ledgerBefore = await ledger();
    await db.exec(read(ROLLBACK));
    expect((await q<any>("select count(*)::int n from pg_views where viewname='evidence_with_attempt'"))[0].n).toBe(0);
    const rows = await rowsOf(1);
    expect(rows).toHaveLength(3);                                                                                               // the three answers that have a response row: no row for the question that has none
    expect(rows.every((r) => r.source_ref.length === 36)).toBe(true);                                                           // no pair references
    expect(row(rows, R(1, 3)).skip_reason).toBe("UNANSWERED");                                                                  // the blank answer is skipped, as before
    expect(await ledger()).toEqual(ledgerBefore);
    await as(ADMIN);
    expect(await rpc("select public.league_ledger_reconcile()")).toBeTruthy();
    await db.exec("reset role");
    await db.exec(read(MIGRATION));                                                                                              // and it can be applied again
    expect((await q<any>("select count(*)::int n from pg_views where viewname='evidence_with_attempt'"))[0].n).toBe(1);
  });
});
