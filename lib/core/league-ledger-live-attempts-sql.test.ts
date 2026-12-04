import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice D): the corrected attempt reader and the live writer for assignment, practice, sponsor and mock attempts. The Phase 01 migrations, the ledger (slice A), the adapters (slice B),
// the challenge live writer (slice C) and this migration are applied unchanged on isolated PostgreSQL.
// public.assessments, assessment_questions, assignments, attempts, responses and the challenge tables are STAND-INS with only the columns the migration reads. qb_submit_attempt is a STAND-IN that follows the
// REAL function's order (grade the answered rows and leave the unanswered ones untouched, then set submitted_at and score in one update, then the status in a second), and qb_complete_attempt a stand-in for the
// budget wrapper that turns any exception into a 400 result and rolls the submission back. The REAL qb_submit_attempt, the budget wrapper (the live core_ copies) and the real tables are NOT exercised here:
// before turning the flag on, run league-attempt-map-check.ps1 on Preview and submit a real attempt of each kind there, then read league_ledger_live_status().
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const LIVE_CHALLENGE = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const MIGRATION = "supabase/migrations/20261204170000_league_ledger_live_attempts.sql";
const ROLLBACK = "supabase/rollback/league_ledger_live_attempts.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE];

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
const failures = async () => q<any>("select * from quizbox_league.ledger_live_failures order by id");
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
const sourceRows = async (attempt?: number) => q<any>("select * from quizbox_league.ledger_source_rows() where source <> 'CHALLENGE' order by source_ref")
  .then((rows) => attempt === undefined ? rows : rows.filter((r) => Array.from({ length: 5 }, (_, n) => R(attempt, n)).includes(r.source_ref)));
const byRef = (rows: any[], attempt: number, qn: number) => rows.find((r) => r.source_ref === R(attempt, qn));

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
const RIGHT = { v: "right" };

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  for (const f of [...CHAIN, MIGRATION]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await enrolment(U(1), SCHOOL_A, "B7", "2026-01-05");                                              // learner 1 is enrolled; learner 2 is not
  await seed();
}, 60_000);
afterAll(async () => { await db.close(); });

describe("the flag is off (the starting state)", () => {
  it("starts off, and every kind of attempt is submitted exactly as before: graded, scored, nothing in the ledger, no failure", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_ledger_live_attempts'"))[0].value).toBe(false);
    await flag("flags.league_hierarchy", true); await flag("flags.league_evidence_ledger", true);
    await flag("flags.league_ledger_live", true);                                                   // the CHALLENGE flag alone does not switch attempts on
    await setup(1, U(1), 1, [[1, "A", undefined, 30], [2, "B", undefined], [3, null, undefined], [4, null, RIGHT]], { assignment: ASG(1) });
    await setup(2, U(1), 2, [[1, "A", undefined]], { assignment: ASG(2) });
    await setup(3, U(2), 3, [[1, "A", undefined, 12]]);
    await setup(4, U(1), 4, [[1, "A", undefined]]);
    await setup(5, U(1), 5, [[1, "B", undefined]]);
    await setup(6, U(1), 6, [[1, "A", undefined]], { allocation: ALLOC });
    await setup(7, U(1), 7, [[1, "A", undefined]]);
    await setup(8, U(1), 1, [[1, "A", undefined]], { assignment: ASG(1) });                          // never submitted
    await setup(9, U(1), 1, [[1, "A", undefined], [2, "A", undefined], [3, "A", undefined]], { assignment: ASG(1), status: "submitted" });
    await q("update public.responses set is_correct = true, marks_awarded = 0 where id=$1", [R(9, 1)]);       // correct with zero marks
    await q("update public.responses set is_correct = true, marks_awarded = 5 where id=$1", [R(9, 2)]);       // 5 marks for a 1-mark question; answer 3 is present but was never graded
    expect(await submit(U(1), 1)).toEqual({ ok: true, score: 3 });
    for (const [a, who] of [[2, 1], [4, 1], [5, 1], [6, 1], [7, 1], [3, 2]] as const) expect(await submit(U(who), a)).toMatchObject({ ok: true });
    expect(await attemptRow(1)).toEqual({ status: "submitted", score: "3" });
    expect(await attemptRow(8)).toMatchObject({ status: "in_progress" });
    expect(await ledger()).toHaveLength(0);
    expect(await failures()).toHaveLength(0);
  });
  it("does nothing either when the attempts flag is on but the ledger flag is off", async () => {
    await flag("flags.league_ledger_live_attempts", true); await flag("flags.league_evidence_ledger", false);
    await setup(20, U(1), 1, [[1, "A", undefined]], { assignment: ASG(1) });
    expect(await submit(U(1), 20)).toMatchObject({ ok: true });
    expect(await ledger()).toHaveLength(0);
    expect(await failures()).toHaveLength(0);
    await flag("flags.league_evidence_ledger", true); await flag("flags.league_ledger_live_attempts", false);
    await q("delete from public.responses where attempt_id=$1", [AT(20)]); await q("delete from public.attempts where id=$1", [AT(20)]);
  });
});

describe("the corrected reader", () => {
  it("keeps the marks and question version the attempt was graded against, not the assignment's own list", async () => {
    const rows = await sourceRows();
    expect(byRef(rows, 1, 1)).toMatchObject({ learner_user_id: U(1), source: "ASSIGNMENT", outcome: "CORRECT", marks_awarded: "2", marks_available: "2", question_id: Q(1), question_version_id: QV2, curriculum_node_id: NODE(1),
      response_seconds: 30, independence: "UNKNOWN", evidence_quality: "CONTROLLED", skip_reason: null });
    expect(byRef(rows, 1, 2)).toMatchObject({ outcome: "INCORRECT", marks_awarded: "0", marks_available: "1", response_seconds: null, skip_reason: null });
  });
  it("counts an answer held in selected_value as answered (the slice B reader read it as unanswered), and a blank one as unanswered", async () => {
    const rows = await sourceRows();
    expect(byRef(rows, 1, 4)).toMatchObject({ outcome: "CORRECT", marks_awarded: "1", marks_available: "1", question_version_id: null, curriculum_node_id: null, skip_reason: null });
    expect(byRef(rows, 1, 3)).toMatchObject({ skip_reason: "UNANSWERED" });
  });
  it("keeps attempts that have no assignment and tells the kinds apart: practice, mock, sponsor, scheduled", async () => {
    const rows = await sourceRows();
    expect(byRef(rows, 2, 1)).toMatchObject({ source: "ASSIGNMENT", evidence_quality: "SELF_PACED" });             // a teacher assignment in mode PRACTICE
    expect(byRef(rows, 3, 1)).toMatchObject({ learner_user_id: U(2), source: "PRACTICE", evidence_quality: "SELF_PACED", response_seconds: 12, skip_reason: null });
    expect(byRef(rows, 4, 1)).toMatchObject({ source: "MOCK", evidence_quality: "SELF_PACED" });
    expect(byRef(rows, 5, 1)).toMatchObject({ source: "SPONSOR", evidence_quality: "COMPETITION", outcome: "INCORRECT" });   // the competition snapshot wins over SELF_PRACTICE
    expect(byRef(rows, 6, 1)).toMatchObject({ source: "ASSIGNMENT", evidence_quality: "UNKNOWN", skip_reason: null });    // allocation, no assignment: its mode is not read
  });
  it("never guesses: a kind it does not know is skipped as UNCLASSIFIED, and an unsubmitted attempt is not read at all", async () => {
    const rows = await sourceRows();
    expect(byRef(rows, 7, 1)).toMatchObject({ source: "UNCLASSIFIED", skip_reason: "UNCLASSIFIED" });
    expect(rows.filter((r) => r.source_ref === R(8, 1))).toHaveLength(0);
  });
  it("skips inconsistent marks and answers that were never graded, and says why", async () => {
    const rows = await sourceRows();
    expect(byRef(rows, 9, 1)).toMatchObject({ skip_reason: "INCONSISTENT_MARKS" });
    expect(byRef(rows, 9, 2)).toMatchObject({ skip_reason: "INCONSISTENT_MARKS" });
    expect(byRef(rows, 9, 3)).toMatchObject({ skip_reason: "NOT_GRADED" });
  });
  it("is read-only and not callable from a browser", async () => {
    await as(U(1));
    await err("select * from quizbox_league.ledger_attempt_rows($1)", [AT(1)], /permission denied/);
    await err("select * from quizbox_league.ledger_source_rows()", [], /permission denied/);
    await db.exec("reset role");
  });
});

describe("the flag is on", () => {
  it("writes the graded answers when a learner submits, as the learner and with no access to the League schema", async () => {
    await flag("flags.league_ledger_live_attempts", true);
    await setup(10, U(1), 1, [[1, "A", undefined, 5], [2, "B", undefined], [3, null, undefined], [4, null, RIGHT]], { assignment: ASG(1) });
    await setup(11, U(1), 5, [[1, "A", undefined]]);
    await setup(12, U(1), 6, [[1, "A", undefined]], { allocation: ALLOC });
    await setup(13, U(1), 7, [[1, "A", undefined]]);
    await setup(14, U(2), 3, [[1, "A", undefined]]);
    expect(await submit(U(1), 10)).toEqual({ ok: true, score: 3 });
    for (const [a, who] of [[11, 1], [12, 1], [13, 1], [14, 2]] as const) expect(await submit(U(who), a)).toMatchObject({ ok: true });
    const rows = await ledger();
    expect(rows.map((r) => r.source_ref).sort()).toEqual([R(10, 1), R(10, 2), R(10, 4), R(11, 1), R(12, 1), R(14, 1)].sort());   // the blank question and the unknown kind are not evidence
    expect(rows.find((r) => r.source_ref === R(10, 1))).toMatchObject({ learner_user_id: U(1), source: "ASSIGNMENT", outcome: "CORRECT", marks_awarded: "2", marks_available: "2", question_id: Q(1), question_version_id: QV2,
      curriculum_node_id: NODE(1), response_seconds: 5, independence: "UNKNOWN", evidence_quality: "CONTROLLED", level_code: "B7", institution_id: SCHOOL_A, market_id: GH });
    expect(rows.find((r) => r.source_ref === R(10, 4))).toMatchObject({ outcome: "CORRECT", marks_awarded: "1" });
    expect(rows.find((r) => r.source_ref === R(11, 1))).toMatchObject({ source: "SPONSOR", evidence_quality: "COMPETITION" });
    expect(rows.find((r) => r.source_ref === R(14, 1))).toMatchObject({ learner_user_id: U(2), source: "PRACTICE", level_code: null, institution_id: null });   // learner 2 has no enrolment: no snapshot
    expect(await failures()).toHaveLength(0);
  });
  it("writes exactly what the backfill reader says: the one-attempt reader and the full reader agree", async () => {
    for (const a of [10, 11, 12, 13, 14]) {
      const one = await q<any>("select * from quizbox_league.ledger_attempt_rows($1) order by source_ref", [AT(a)]);
      expect(one.length).toBeGreaterThan(0);
      expect(one).toEqual(await sourceRows(a));
    }
  });
  it("fires only on the change to submitted: submitting again, or editing the attempt, does not even try to write; reopening and resubmitting tries again and finds everything already there", async () => {
    // The writer is idempotent, so a needless second firing would leave no trace in the ledger. A spy on the ledger's insert (it runs before the conflict check) counts every attempt to write.
    await ddl(`create table public.test_spy(n integer not null); insert into public.test_spy values (0);
               create function public.test_spy_fn() returns trigger language plpgsql as $f$ begin update public.test_spy set n = n + 1; return new; end $f$;
               create trigger test_spy before insert on quizbox_league.evidence_ledger for each row execute function public.test_spy_fn();`);
    const spy = async () => (await q<{ n: number }>("select n from public.test_spy"))[0].n;
    const before = (await ledger()).length;
    expect(await submit(U(1), 10)).toMatchObject({ already_submitted: true });
    await q("update public.attempts set score = 99 where id=$1", [AT(10)]);
    await q("update public.attempts set status = 'submitted' where id=$1", [AT(10)]);                 // submitted to submitted: not a change
    expect(await spy()).toBe(0);
    await q("update public.attempts set status = 'in_progress' where id=$1", [AT(10)]);
    expect(await spy()).toBe(0);
    await q("update public.attempts set status = 'submitted' where id=$1", [AT(10)]);                 // a real change to submitted: it tries (3 answers) and the ledger already holds them
    expect(await spy()).toBe(3);
    await q("update public.attempts set score = 3 where id=$1", [AT(10)]);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(0);
    await ddl("drop trigger test_spy on quizbox_league.evidence_ledger; drop function public.test_spy_fn(); drop table public.test_spy");
  });
  it("leaves the attempt and its answers exactly as the submission made them", async () => {
    expect(await attemptRow(10)).toEqual({ status: "submitted", score: "3" });
    const r = await q<any>("select question_id, is_correct, marks_awarded from public.responses where attempt_id=$1 order by question_id", [AT(10)]);
    expect(r.map((x) => [x.is_correct, x.marks_awarded])).toEqual([[true, "2"], [false, "0"], [null, "0"], [true, "1"]]);
  });
  it("only adds one trigger to attempts, as an AFTER UPDATE OF status, and leaves the challenge trigger alone", async () => {
    const t = await q<any>("select tgname, pg_get_triggerdef(oid) as def from pg_trigger where tgrelid='public.attempts'::regclass and not tgisinternal");
    expect(t.map((x) => x.tgname)).toEqual(["attempt_ledger"]);
    expect(t[0].def).toMatch(/AFTER UPDATE OF status ON public\.attempts/);
    expect((await q<any>("select tgname from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal")).map((x) => x.tgname)).toEqual(["challenge_attempt_ledger"]);
  });
});

describe("the preview, the backfill and the reconcile read the corrected facts", () => {
  it("previews what is still to write, by source, with the skips and why", async () => {
    await as(ADMIN);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    expect(p.sources.ASSIGNMENT).toMatchObject({ would_write: 5, already_in_ledger: 4, would_have_snapshot: 5, would_have_question_version: 1, would_have_node: 4, would_have_response_time: 1, skipped_unanswered: 2,
      skipped_inconsistent_marks: 2, skipped_not_graded: 1, learners: 1, by_quality: { CONTROLLED: 3, SELF_PACED: 1, UNKNOWN: 1 } });
    expect(p.sources.PRACTICE).toMatchObject({ would_write: 1, already_in_ledger: 1, would_have_snapshot: 0, would_have_response_time: 1 });
    expect(p.sources.MOCK).toMatchObject({ would_write: 1, already_in_ledger: 0 });
    expect(p.sources.SPONSOR).toMatchObject({ would_write: 1, already_in_ledger: 1, by_quality: { COMPETITION: 1 } });
    expect(p.sources.UNCLASSIFIED).toMatchObject({ would_write: 0, skipped_unclassified: 2 });
    expect(p.rows_under_another_source).toBe(0);
    expect(p.assignment_attempts_not_submitted).toBe(1);
  });
  it("writes the attempts the live writer did not see (submitted while the flag was off), once, and then finds nothing to add", async () => {
    await as(ADMIN);
    await err("select public.league_ledger_backfill_apply(false, 500)", [], /LG_CONFIRMATION_REQUIRED/);
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 8, remaining: 0 });
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 0, remaining: 0 });
    const bySource = Object.fromEntries((await q<any>("select source, count(*)::int n from quizbox_league.evidence_ledger group by 1")).map((r) => [r.source, r.n]));
    expect(bySource).toEqual({ ASSIGNMENT: 9, PRACTICE: 2, SPONSOR: 2, MOCK: 1 });
  });
  it("reconciles: nothing missing, nothing different, and the skips by reason", async () => {
    await as(ADMIN);
    const rec = await rpc<any>("select public.league_ledger_reconcile()");
    for (const s of ["ASSIGNMENT", "PRACTICE", "SPONSOR", "MOCK", "CHALLENGE"]) expect(rec[s], s).toMatchObject({ missing_from_ledger: 0, differs_from_source: 0, ledger_without_source: 0 });
    expect(rec.ASSIGNMENT).toMatchObject({ source_rows: 14, writable: 9, ledger_rows: 9, skipped: 5, skipped_by_reason: { UNANSWERED: 2, INCONSISTENT_MARKS: 2, NOT_GRADED: 1 } });
    expect(rec.UNCLASSIFIED).toMatchObject({ source_rows: 2, writable: 0, ledger_rows: 0, skipped_by_reason: { UNCLASSIFIED: 2 } });
    expect(rec.attempts.score_differs).toBe(0);
    expect(rec.attempts.unrecorded_questions).toBeGreaterThan(0);
    expect(rec.challenge_attempts.score_differs).toBe(0);
  });
  it("notices when an attempt's recorded score no longer matches its answers", async () => {
    await q("update public.attempts set score = 99 where id=$1", [AT(10)]);
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_reconcile()")).attempts.score_differs).toBe(1);
    await q("update public.attempts set score = 3 where id=$1", [AT(10)]);
  });
  it("notices when an answer is changed after it was recorded", async () => {
    await q("update public.responses set is_correct = false, marks_awarded = 0 where id=$1", [R(10, 1)]);
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_reconcile()")).ASSIGNMENT.differs_from_source).toBe(1);
    await q("update public.responses set is_correct = true, marks_awarded = 2 where id=$1", [R(10, 1)]);
  });
});

describe("a problem in the ledger never stops a submission", () => {
  it("when the ledger write fails, the learner still submits, nothing half-written stays, and the failure is recorded", async () => {
    for (const a of [15, 16, 17, 18, 19]) await setup(a, U(1), 1, [[1, "A", undefined], [2, "B", undefined]], { assignment: ASG(1) });
    await ddl(`create function public.test_boom() returns trigger language plpgsql as $f$ begin raise exception 'boom: ledger unavailable'; end $f$;
               create trigger test_boom before insert on quizbox_league.evidence_ledger for each row execute function public.test_boom();`);
    const before = (await ledger()).length;
    expect(await submit(U(1), 15)).toEqual({ ok: true, score: 2 });                                // the budget wrapper would have rolled the submission back had the trigger raised
    expect(await attemptRow(15)).toEqual({ status: "submitted", score: "2" });
    expect((await ledger()).length).toBe(before);
    const f = await failures();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ source: "ATTEMPT", source_ref: AT(15) });
    expect(f[0].message).toMatch(/boom/);
  });
  it("even when the failure cannot be recorded either", async () => {
    await ddl("alter table quizbox_league.ledger_live_failures add constraint test_never check (false) not valid");
    expect(await submit(U(1), 16)).toEqual({ ok: true, score: 2 });
    expect(await attemptRow(16)).toMatchObject({ status: "submitted" });
    expect(await failures()).toHaveLength(1);
    await ddl("alter table quizbox_league.ledger_live_failures drop constraint test_never");
  });
  it("rolls back a half-written attempt: if the second row fails, the first is not kept", async () => {
    await ddl(`create or replace function public.test_boom() returns trigger language plpgsql as $f$ begin if new.outcome = 'INCORRECT' then raise exception 'boom on second row'; end if; return new; end $f$;`);
    const before = (await ledger()).length;
    await submit(U(1), 17);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(2);
  });
  it("shows the failures to an administrator only, as counts and short messages", async () => {
    await as(ADMIN);
    const s = await rpc<any>("select public.league_ledger_live_status()");
    expect(s).toMatchObject({ live_enabled: true, attempts_live_enabled: true, failures_total: 2, failures_last_7_days: 2, failures_by_source: { ATTEMPT: 2 } });
    expect(s.recent).toHaveLength(2);
    expect(JSON.stringify(s)).not.toContain(U(1));
    for (const who of [U(1), STAFF, GUARDIAN]) { await as(who); await err("select public.league_ledger_live_status()", [], /LG_NOT_AUTHORISED/); }
    await as(null); await err("select public.league_ledger_live_status()", [], /permission denied/);
    await as(U(1)); await err("select * from quizbox_league.ledger_live_failures", [], /permission denied/);
    await db.exec("reset role");
  });
  it("loses nothing: the missed attempts show up as missing, and the backfill writes them once the fault is gone", async () => {
    await ddl("drop trigger test_boom on quizbox_league.evidence_ledger");
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_reconcile()")).ASSIGNMENT.missing_from_ledger).toBe(6);    // attempts 15, 16 and 17: two answers each
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 6, remaining: 0 });
    expect((await rpc<any>("select public.league_ledger_reconcile()")).ASSIGNMENT).toMatchObject({ missing_from_ledger: 0, differs_from_source: 0 });
  });
  it("then writes the next live submission normally", async () => {
    const before = (await ledger()).length;
    await submit(U(1), 18);
    expect((await ledger()).length).toBe(before + 2);
    expect(await failures()).toHaveLength(2);
  });
  it("does not write when the flag is switched off again", async () => {
    await flag("flags.league_ledger_live_attempts", false);
    const before = (await ledger()).length;
    await submit(U(1), 19);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(2);
    expect(await attemptRow(19)).toEqual({ status: "submitted", score: "2" });
    await flag("flags.league_ledger_live_attempts", true);
  });
});

describe("answers already recorded under another source", () => {
  it("are reported by the preview, and the apply refuses to record them a second time", async () => {
    // What the slice B reader would have done to a sponsor attempt: recorded it as ASSIGNMENT.
    await setup(21, U(1), 5, [[1, "A", undefined]], { status: "submitted" });
    await q("update public.responses set is_correct = true, marks_awarded = 1 where id=$1", [R(21, 1)]);
    await q("select quizbox_league.ledger_append($1,'ASSIGNMENT',$2,now(),'CORRECT',1,1,$3,null,$4,null,'UNKNOWN','CONTROLLED')", [U(1), R(21, 1), Q(1), NODE(1)]);
    const before = (await ledger()).length;
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_backfill_preview()")).rows_under_another_source).toBe(1);
    await err("select public.league_ledger_backfill_apply(true, 500)", [], /LG_SOURCE_MISMATCH/);
    expect((await ledger()).length).toBe(before);
  });
});

describe("migration and rollback", () => {
  const fresh = async (chain: string[], shape = sources) => {
    const d = new PGlite();
    await d.exec(base); await d.exec(shape);
    for (const f of chain) await d.exec(read(f));
    return d;
  };
  const n = async (d: PGlite, sql: string) => (await d.query<{ n: number }>(sql)).rows[0].n;
  const FUNCS = "('ledger_source_rows','league_ledger_backfill_preview','league_ledger_backfill_apply','league_ledger_reconcile','league_ledger_live_status')";
  it("can be applied twice", async () => {
    await db.exec(read(MIGRATION));
    expect(await q("select tgname from pg_trigger where tgrelid='public.attempts'::regclass and not tgisinternal")).toHaveLength(1);
  });
  it("refuses to install when a table lacks a column the reader needs, and says which", async () => {
    const d = await fresh(CHAIN, sources.replace(", competition_snapshot_id uuid", ""));
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*competition_snapshot_id/);
      await d.exec("rollback");
      expect(await n(d, "select count(*)::int n from pg_trigger where tgrelid='public.attempts'::regclass and not tgisinternal")).toBe(0);
    } finally { await d.close(); }
  }, 60_000);
  it("is removed by the rollback: no trigger, no new functions, no flag; the slice B and C functions are back as they were; evidence stays; submission is as before", async () => {
    const a = await fresh([...CHAIN, MIGRATION]), b = await fresh(CHAIN);
    try {
      await a.exec(read(ROLLBACK));
      expect(await n(a, "select count(*)::int n from pg_trigger where tgrelid='public.attempts'::regclass and not tgisinternal")).toBe(0);
      expect(await n(a, "select count(*)::int n from pg_proc where proname in ('ledger_attempt_live','ledger_attempt_rows')")).toBe(0);
      expect(await n(a, "select count(*)::int n from public.platform_settings where key='flags.league_ledger_live_attempts'")).toBe(0);
      expect(await n(a, "select count(*)::int n from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal")).toBe(1);
      expect(await n(a, "select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(2);
      const sig = async (d: PGlite) => (await d.query<any>(`select proname, md5(prosrc) as h from pg_proc where proname in ${FUNCS} order by proname`)).rows;
      expect(await sig(a)).toEqual(await sig(b));
      await a.exec(read(MIGRATION));
      expect(await n(a, "select count(*)::int n from pg_trigger where tgrelid='public.attempts'::regclass and not tgisinternal")).toBe(1);
    } finally { await a.close(); await b.close(); }
  }, 120_000);
});
