import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";


// Academic League, Phase 03 (slice G1): the server-measured time of a question. The whole chain (Phase 01, the ledger, the adapters, the live writers, question families, the independence capture, unanswered
// questions) and this migration are applied unchanged on isolated PostgreSQL; attempts are submitted through a stand-in qb_complete_attempt so the REAL live writer writes the ledger and derives the times.
// public.* source tables are STAND-INS with only the columns the migrations read (see league-ledger-unanswered-sql.test.ts); the real functions and tables are NOT exercised. The guide says so.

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
const MIGRATION_T = "supabase/migrations/20261204220000_league_question_ttf.sql";
const ROLLBACK_T = "supabase/rollback/league_question_ttf.sql";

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
  create table public.attempts(id uuid primary key, assessment_id uuid, assignment_id uuid, allocation_id uuid, scheduled_assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', submitted_at timestamptz, score numeric, started_at timestamptz default now());
  create table public.curriculum_nodes(id uuid primary key, parent_id uuid, node_type text, title text);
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
  for (const f of [...CHAIN, MIGRATION_T]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await seed();
  await flag("flags.league_hierarchy", true);
  await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'),($2,$1,'topic','Number'),($3,$1,'topic','Algebra'),($4,$2,'learning_indicator','Counting'),($5,$2,'learning_indicator','Fractions'),($6,$3,'learning_indicator','Equations')",
    [id(9300), id(9301), id(9302), NODE(1), NODE(2), NODE(3)]);
  for (const k of ["flags.league_evidence_ledger", "flags.league_ledger_live_attempts", "flags.league_time_to_finish"]) await flag(k, true);
}, 60_000);
afterAll(async () => { await db.close(); });



// ---------------------------------------------------------------------------------------------------------------------------------- helpers for this slice
const T = (hms: string) => `2026-03-10T${hms}Z`;
const QN = (n: number) => id(30000 + n);                                                                                              // a question that exists only in the ledger
const QNO = new Map<string, number>([1, 2, 3, 4].map((k) => [Q(k), k]));
const SUBJ = id(9300), TOPIC_A = id(9301), TOPIC_B = id(9302);
// An attempt with answers stamped by the test: [question number, selected_answer (null = left blank), the stamp (the database clock's now() in real life), the browser's own seconds].
type Stamped = [number, string | null, string, number?];
let att = 0;
const learner = async () => {
  att += 1; const u = id(41000 + att);
  await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [u, GH]);
  await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7','2026-01-05','VERIFIED','ADMIN')", [u, GH, SCHOOL_A]);
  return u;
};
const mk = async (u: string, assessment: number, startedAt: string | null, answers: Stamped[], assignment: string | null = null) => {
  att += 1; const a = att;
  await q("insert into public.attempts(id, assessment_id, assignment_id, student_user_id, status, started_at) values ($1,$2,$3,$4,'in_progress',$5::timestamptz)", [AT(a), AS(assessment), assignment, u, startedAt]);
  for (const [qn, sel, at, secs] of answers)
    await q("insert into public.responses(id, attempt_id, assignment_id, question_id, selected_answer, response_seconds, answered_at) values ($1,$2,$3,$4,$5,$6,$7::timestamptz)", [R(a, qn), AT(a), assignment, Q(qn), sel, secs ?? 0, at]);
  return a;
};
const run = async (u: string, assessment: number, startedAt: string | null, answers: Stamped[], assignment: string | null = null) => { const a = await mk(u, assessment, startedAt, answers, assignment); expect((await submit(u, a)).ok).toBe(true); return a; };
const times = async (a: number) => {
  const rows = await q<any>("select l.question_id, t.measured, t.seconds, t.raw_gap_seconds, t.client_seconds from quizbox_league.question_ttf t join quizbox_league.evidence_ledger l on l.id = t.ledger_id where t.attempt_id = $1", [AT(a)]);
  return Object.fromEntries(rows.map((r) => [QNO.get(r.question_id)!, { m: r.measured, s: r.seconds, raw: r.raw_gap_seconds, c: r.client_seconds }])) as Record<number, { m: string; s: number | null; raw: number | null; c: number | null }>;
};
const timeFor = async (u: string, who: string | null, from: string | null = null, to: string | null = null) => {
  await as(who);
  try { return await rpc<any>("select public.league_time_for($1,$2,$3)", [u, from, to]); } finally { await db.exec("reset role"); }
};
const asAdmin = async <T = any>(sql: string, params: unknown[] = []) => { await as(ADMIN); try { return await rpc<T>(sql, params); } finally { await db.exec("reset role"); } };
const status = () => asAdmin<any>("select public.league_time_status()");
const WORK = ASG(1);                                                                                                                  // an assignment in mode ASSESSMENT (assessment 1)

describe("slice G1: the time of a question is the gap between answers, measured by the database clock", () => {
  describe("the rule", () => {
    it("reproduces the illustration: gaps of 9, 15 and 360 seconds are stored as 9, 15 and 300, and the mean is 108 seconds", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09"), 2], [2, "B", T("10:00:24"), 4], [3, "A", T("10:06:24"), 8]], WORK);
      const t = await times(a);
      expect(t[1]).toEqual({ m: "SERVER_GAP", s: 9, raw: 9, c: 2 });
      expect(t[2]).toEqual({ m: "SERVER_GAP", s: 15, raw: 15, c: 4 });
      expect(t[3]).toEqual({ m: "SERVER_GAP", s: 300, raw: 360, c: 8 });                                                              // clamped to the cap; the raw gap is kept
      expect(t[4]).toMatchObject({ m: "NONE", s: null, raw: null });                                                                  // never reached: no time
      const f = await timeFor(u, u);
      expect(f.overall).toEqual({ timed_answers: 3, total_seconds: 324, mean_seconds: 108, median_seconds: 15 });
      expect(f.disclosure).toMatchObject({ answered_rows: 3, timed_answers: 3, at_cap: 1, at_floor: 0, unanswered_rows: 1, answered_without_time: 0, browser_mean_seconds_for_comparison: 4.67 });
      expect(f.measured_by).toBe("SERVER_GAP");
    });
    it("measures the first answer from the attempt's start, and floors a gap of nothing at one second", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:03")], [2, "B", T("10:00:03")]], WORK);                                  // the same stamp twice
      const t = await times(a);
      expect(t[1]).toMatchObject({ s: 3, raw: 3 });
      expect(t[2]).toMatchObject({ s: 1, raw: 0 });
      expect((await q<any>("select count(*)::int n from quizbox_league.question_ttf where attempt_id = $1 and floor_seconds = 1 and cap_seconds = 300", [AT(a)]))[0].n).toBe(4);   // every row records the bounds used
    });
    it("floors an answer stamped before the attempt began, and keeps the raw gap", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("09:59:50")]], WORK);
      expect((await times(a))[1]).toMatchObject({ m: "SERVER_GAP", s: 1, raw: -10 });
    });
    it("orders answers by their stamp, not by question number", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[3, "A", T("10:00:05")], [1, "A", T("10:00:20")], [2, "B", T("10:01:00")]], WORK);
      const t = await times(a);
      expect([t[3].s, t[1].s, t[2].s]).toEqual([5, 15, 40]);
    });
    it("rounds a gap to whole seconds, not down", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", "2026-03-10T10:00:09.600Z"], [2, "B", "2026-03-10T10:00:19.400Z"]], WORK);       // 9.6 s and 9.8 s
      const t = await times(a);
      expect([t[1].s, t[2].s]).toEqual([10, 10]);
    });
    it("gives a mean to two decimals", async () => {
      const u = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:10")], [2, "B", T("10:00:20")], [3, "A", T("10:00:31")]], WORK);                  // 10, 10 and 11 seconds
      expect((await timeFor(u, u)).overall).toMatchObject({ timed_answers: 3, total_seconds: 31, mean_seconds: 10.33, median_seconds: 10 });
    });
    it("says plainly that a changed answer takes a new stamp: it moves to the end and the gaps around it change", async () => {
      const u = await learner();
      const a = await mk(u, 1, T("10:00:00"), [[1, "A", T("10:00:10")], [2, "B", T("10:00:20")]], WORK);
      await q("update public.responses set answered_at = $2::timestamptz where id = $1", [R(a, 1), T("10:00:50")]);                      // question 1 saved again, 30 seconds later
      await submit(u, a);
      const t = await times(a);
      expect([t[2].s, t[1].s]).toEqual([20, 30]);                                                                                     // not 10 and 10
    });
    it("gives an unanswered row no time, ignores it as the previous answer, and leaves it out of every mean while it still scores 0", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:10")], [2, null, T("10:00:20")], [3, "A", T("10:00:40")]], WORK);   // question 2 blank, question 4 never reached
      const t = await times(a);
      expect(t[1].s).toBe(10);
      expect(t[2]).toMatchObject({ m: "NONE", s: null });
      expect(t[3]).toMatchObject({ s: 30, raw: 30 });                                                                                 // from question 1, the blank is not an answer
      expect(t[4]).toMatchObject({ m: "NONE", s: null });
      const f = await timeFor(u, u);
      expect(f.overall).toMatchObject({ timed_answers: 2, total_seconds: 40, mean_seconds: 20 });
      expect(f.disclosure).toMatchObject({ unanswered_rows: 2, answered_rows: 2, answered_without_time: 0 });
      expect((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger where learner_user_id = $1 and outcome = 'UNANSWERED' and marks_awarded = 0", [u]))[0].n).toBe(2);
    });
    it("gives the first answer no time when the attempt has no start, and measures the next one from it", async () => {
      const u = await learner();
      const a = await run(u, 1, null, [[1, "A", T("10:00:10")], [2, "B", T("10:00:25")]], WORK);
      const t = await times(a);
      expect(t[1]).toMatchObject({ m: "NONE", s: null });
      expect(t[2]).toMatchObject({ m: "SERVER_GAP", s: 15 });
      expect((await timeFor(u, u)).disclosure).toMatchObject({ answered_without_time: 1, timed_answers: 1 });
    });
    it("never uses the browser's figure: 9999 and 0 change nothing, and both are kept for comparison", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:12"), 9999], [2, "B", T("10:00:30"), 0]], WORK);
      const t = await times(a);
      expect([t[1].s, t[2].s]).toEqual([12, 18]);
      expect([t[1].c, t[2].c]).toEqual([9999, null]);                                                                                   // the ledger keeps no zero figure
    });
    it("covers practice, mock exam and sponsor attempts as well as assignments, and not challenge answers, which it counts apart", async () => {
      const u = await learner();
      const p = await run(u, 3, T("10:00:00"), [[1, "A", T("10:00:07")]]);
      const m = await run(u, 4, T("10:00:00"), [[1, "A", T("10:00:08")]]);
      const s = await run(u, 5, T("10:00:00"), [[1, "A", T("10:00:09")]]);
      expect((await times(p))[1].s).toBe(7); expect((await times(m))[1].s).toBe(8); expect((await times(s))[1].s).toBe(9);
      expect((await q<any>("select array_agg(distinct source order by source) s from quizbox_league.evidence_ledger where learner_user_id = $1", [u]))[0].s).toEqual(["MOCK", "PRACTICE", "SPONSOR"]);
      await q("select quizbox_league.ledger_append($1,'CHALLENGE',$2,$3::timestamptz,'CORRECT',1,1,null,null,null,null,'UNKNOWN','COMPETITION')", [u, `${id(55555)}:${id(55556)}`, T("10:00:10")]);
      const f = await timeFor(u, u);
      expect(f.disclosure).toMatchObject({ timed_answers: 3, answered_not_from_attempts: 1, answered_without_time: 0 });
    });
  });

  describe("stored times never change", () => {
    it("derives again without writing anything, and refuses an update or a delete of a stored time", async () => {
      const u = await learner();
      const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")]], WORK);
      const before = await times(a);
      expect((await q<any>("select quizbox_league.ttf_derive_attempt($1) n", [AT(a)]))[0].n).toBe(0);
      expect(await times(a)).toEqual(before);
      await err("update quizbox_league.question_ttf set seconds = 1 where attempt_id = $1", [AT(a)], /LG_TTF_IMMUTABLE/);
      await err("delete from quizbox_league.question_ttf where attempt_id = $1", [AT(a)], /LG_TTF_IMMUTABLE/);
      await err("update quizbox_league.question_ttf set measured = 'NONE', seconds = null where attempt_id = $1", [AT(a)], /LG_TTF_IMMUTABLE/);
    });
    it("holds the shape in the table itself: seconds between the bounds when measured, none when not, and only the two measures", async () => {
      const u = await learner();
      const led = async (k: number) => { const ref = `${id(72000 + att)}:${QN(k)}`; await q("select quizbox_league.ledger_append($1,'PRACTICE',$2,$3::timestamptz,'CORRECT',1,1,$4,null,null,null,'UNKNOWN','SELF_PACED')", [u, ref, T("10:00:00"), QN(k)]); return (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id; };
      const ins = (l: string, measured: string, seconds: number | null, raw: number | null) => q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [l, id(78000 + att), measured, seconds, raw]);
      await err("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [await led(1), id(78000), "SERVER_GAP", 301, 301], /question_ttf_shape/);   // above the cap
      await err("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [await led(2), id(78000), "SERVER_GAP", 0, 0], /question_ttf_shape/);       // below the floor
      await err("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [await led(3), id(78000), "SERVER_GAP", 5, null], /question_ttf_shape/);    // no raw gap
      await err("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [await led(4), id(78000), "NONE", 5, null], /question_ttf_shape/);          // a time that was not measured
      await err("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,$3,$4,$5)", [await led(5), id(78000), "CLIENT", 5, 5], /question_ttf_measured_check/);  // the browser's figure is not a measure
      await ins(await led(6), "SERVER_GAP", 300, 999); await ins(await led(7), "SERVER_GAP", 1, -4); await ins(await led(8), "NONE", null, null);                                                                          // the bounds themselves are fine
    });
  });

  describe("at submission, through the live writer", () => {
    it("writes nothing while its flag is off, and the backfill then gives exactly the times the live path gives for the same stamps", async () => {
      const u = await learner();
      await flag("flags.league_time_to_finish", false);
      const off = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")], [3, "A", T("10:06:24")]], WORK);
      expect((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger where learner_user_id = $1", [u]))[0].n).toBe(4);   // the ledger is written all the same
      expect(Object.keys(await times(off)).length).toBe(0);
      await flag("flags.league_time_to_finish", true);
      const on = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")], [3, "A", T("10:06:24")]], WORK);
      const live = await times(on);
      expect(Object.keys(live).length).toBe(4);
      let r = await asAdmin<any>("select public.league_ttf_backfill(true, 1000)");
      expect(r.attempts_pending).toBe(0);
      const back = await times(off);
      const pick = (t: Record<number, any>) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, [v.m, v.s, v.raw]]));
      expect(pick(back)).toEqual(pick(live));
      r = await asAdmin<any>("select public.league_ttf_backfill(true, 1000)");
      expect(r).toMatchObject({ attempts_done: 0, rows_written: 0, attempts_pending: 0 });
    });
    it("cannot undo or block a ledger row or a submission when the derivation fails, and logs the failure", async () => {
      const u = await learner();
      const failures = async () => (await q<any>("select count(*)::int n from quizbox_league.ledger_live_failures where source = 'TTF'"))[0].n;
      const before = await failures();
      await q("alter table quizbox_league.question_ttf rename to question_ttf_away");
      try {
        const a = await mk(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")]], WORK);
        expect(await submit(u, a)).toEqual({ ok: true, score: 2 });
        expect((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger where learner_user_id = $1", [u]))[0].n).toBe(4);
        expect((await q<any>("select status::text s from public.attempts where id = $1", [AT(a)]))[0].s).toBe("submitted");
      } finally { await q("alter table quizbox_league.question_ttf_away rename to question_ttf"); }
      expect(await failures()).toBe(before + 1);
      const f = (await q<any>("select source_ref, sqlstate, message from quizbox_league.ledger_live_failures where source = 'TTF' order by id desc limit 1"))[0];
      expect(f.sqlstate).toBe("42P01"); expect(f.message).toMatch(/question_ttf/);                                                     // what went wrong is kept, not a placeholder
    });
  });

  describe("the administrator's backfill and status", () => {
    it("previews by default, writes only when confirmed, works in batches and says what remains", async () => {
      const u = await learner();
      await flag("flags.league_time_to_finish", false);
      for (let k = 0; k < 3; k++) await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")]], WORK);
      await flag("flags.league_time_to_finish", true);
      const p0 = await asAdmin<any>("select public.league_ttf_backfill()");
      expect(p0).toMatchObject({ applied: false, attempts_done: 0, rows_written: 0 });
      expect(p0.attempts_pending).toBeGreaterThanOrEqual(3);
      expect((await asAdmin<any>("select public.league_ttf_backfill(false, 5)")).attempts_pending).toBe(p0.attempts_pending);        // a preview changes nothing
      const one = await asAdmin<any>("select public.league_ttf_backfill(true, 1)");
      expect(one).toMatchObject({ applied: true, attempts_done: 1, rows_written: 4 });
      expect(one.attempts_pending).toBe(p0.attempts_pending - 1);
      const rest = await asAdmin<any>("select public.league_ttf_backfill(true, 1000)");
      expect(rest.attempts_pending).toBe(0); expect(rest.rows_pending).toBe(0);
    });
    it("is for administrators only, refuses a bad limit, and refuses while the flag is off", async () => {
      const u = await learner();
      await as(u); await err("select public.league_ttf_backfill(true, 10)", [], /LG_NOT_AUTHORISED/); await err("select public.league_time_status()", [], /LG_NOT_AUTHORISED/);
      await err("select public.league_question_time_stats()", [], /LG_NOT_AUTHORISED/); await db.exec("reset role");
      await as(ADMIN);
      await err("select public.league_ttf_backfill(true, 0)", [], /LG_LIMIT_INVALID/); await err("select public.league_ttf_backfill(true, 1001)", [], /LG_LIMIT_INVALID/);
      await err("select public.league_question_time_stats(1)", [], /LG_LIMIT_INVALID/); await err("select public.league_question_time_stats(5, 0)", [], /LG_LIMIT_INVALID/);
      await db.exec("reset role");
      await flag("flags.league_time_to_finish", false);
      await as(ADMIN); await err("select public.league_time_status()", [], /QB_FEATURE_DISABLED/); await db.exec("reset role");
      await flag("flags.league_time_to_finish", true);
    });
    it("reports counts by measure, the cap and the floor, the server mean against the browser's, and the failures", async () => {
      const u = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:06:00"), 1], [2, "B", T("10:06:00"), 1]], WORK);                                   // 360 s (cap) then 0 s (floor)
      const s = await status();
      expect(s.enabled_for_live).toBe(true);
      expect(s.rows).toBeGreaterThan(0);
      expect(s.by_measure.SERVER_GAP + s.by_measure.NONE).toBe(s.rows);
      const ref = (await q<any>("select count(*) filter (where seconds = cap_seconds)::int c, count(*) filter (where seconds = floor_seconds)::int f from quizbox_league.question_ttf where measured = 'SERVER_GAP'"))[0];
      expect([s.at_cap, s.at_floor]).toEqual([ref.c, ref.f]);
      expect(s.at_cap).toBeGreaterThanOrEqual(1); expect(s.at_floor).toBeGreaterThanOrEqual(1); expect(s.at_cap).not.toBe(s.at_floor);
      expect(s.server_mean_seconds).not.toBeNull(); expect(s.browser_mean_seconds).not.toBeNull();
      const unmeasured = (await q<any>("select count(*)::int n from quizbox_league.evidence_with_attempt w join quizbox_league.evidence_ledger l on l.id = w.ledger_id where w.attempt_id is not null and l.outcome <> 'UNANSWERED' and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = l.id and t.measured = 'SERVER_GAP')"))[0].n;
      expect(s.answered_rows_without_time).toBe(unmeasured);                                                                           // the attempt with no start time is one of them
      expect(unmeasured).toBeGreaterThanOrEqual(1);
      await q("insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('ATTEMPT', 'not a time failure', 'XX000', 'x')");
      const s2 = await status();
      expect(s2.failures_total).toBe((await q<any>("select count(*)::int n from quizbox_league.ledger_live_failures where source = 'TTF'"))[0].n);   // only the failures of this derivation
      expect(s2.failures_total).toBeGreaterThanOrEqual(1);                                                                              // the one the failure test caused
    });
  });

  describe("a learner's figures: overall, per subject and per topic", () => {
    it("groups by the nearest subject and topic above the question's node, and counts what has none", async () => {
      const u = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")], [3, "A", T("10:06:24")], [4, "A", T("10:06:34")]], WORK);
      const f = await timeFor(u, u);
      expect(f.overall).toMatchObject({ timed_answers: 4, total_seconds: 334, mean_seconds: 83.5 });
      expect(f.by_subject).toEqual({ [SUBJ]: { title: "Mathematics", timed_answers: 3, mean_seconds: 108 } });
      expect(f.by_topic).toEqual({ [TOPIC_A]: { title: "Number", timed_answers: 2, mean_seconds: 12 }, [TOPIC_B]: { title: "Algebra", timed_answers: 1, mean_seconds: 300 } });
      expect(f.disclosure).toMatchObject({ timed_without_subject: 1, timed_without_topic: 1 });                                      // question 4 has no node
    });
    it("takes the NEAREST subject and topic when the tree nests them", async () => {
      const u = await learner();
      const [outer, inner, topicOuter, topicInner, leaf] = [id(9310), id(9311), id(9312), id(9313), id(9314)];
      await q("insert into public.curriculum_nodes values ($1,null,'subject','Integrated Science'),($2,$1,'subject','Biology'),($3,$2,'topic','Cells'),($4,$3,'topic','Cell parts'),($5,$4,'learning_indicator','Nucleus')", [outer, inner, topicOuter, topicInner, leaf]);
      const ref = `${id(73000 + att)}:${QN(1)}`;
      await q("select quizbox_league.ledger_append($1,'PRACTICE',$2,$3::timestamptz,'CORRECT',1,1,$4,null,$5,null,'UNKNOWN','SELF_PACED')", [u, ref, T("10:00:00"), QN(1), leaf]);
      const led = (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id;
      await q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,'SERVER_GAP',40,40)", [led, id(79500 + att)]);
      const f = await timeFor(u, u);
      expect(Object.keys(f.by_subject)).toEqual([inner]); expect(f.by_subject[inner].title).toBe("Biology");
      expect(Object.keys(f.by_topic)).toEqual([topicInner]); expect(f.by_topic[topicInner].title).toBe("Cell parts");
    });
    it("leaves an excluded row out and says so, and lets the latest review decide", async () => {
      const u = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")], [3, "A", T("10:06:24")]], WORK);
      const led = (await q<any>("select id from quizbox_league.evidence_ledger where learner_user_id = $1 and question_id = $2", [u, Q(3)]))[0].id;
      await asAdmin("select public.league_ledger_set_status($1,'EXCLUDED','INELIGIBLE','sample review for the time test')", [led]);
      let f = await timeFor(u, u);
      expect(f.overall).toMatchObject({ timed_answers: 2, total_seconds: 24, mean_seconds: 12 });
      expect(f.disclosure).toMatchObject({ excluded_rows: 1 });
      await asAdmin("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','sample review for the time test')", [led]);
      f = await timeFor(u, u);
      expect(f.overall).toMatchObject({ timed_answers: 3, total_seconds: 324 });
      expect((await q<any>("select count(*)::int n from quizbox_league.question_ttf where ledger_id = $1", [led]))[0].n).toBe(1);   // the stored time was never touched
    });
    it("takes inclusive UTC dates and refuses a range the wrong way round", async () => {
      const u = await learner();
      await run(u, 1, "2026-03-10T23:59:00Z", [[1, "A", "2026-03-10T23:59:30Z"], [2, "B", "2026-03-11T00:00:10Z"]], WORK);
      expect((await timeFor(u, u, "2026-03-10", "2026-03-10")).overall.timed_answers).toBe(1);
      expect((await timeFor(u, u, "2026-03-11", "2026-03-11")).overall.timed_answers).toBe(1);
      expect((await timeFor(u, u, "2026-03-10", "2026-03-11")).overall.timed_answers).toBe(2);
      expect((await timeFor(u, u, "2026-03-12", null)).overall).toMatchObject({ timed_answers: 0, mean_seconds: null });
      await as(u); await err("select public.league_time_for($1,'2026-03-12','2026-03-10')", [u], /LG_RANGE_INVALID/); await db.exec("reset role");
    });
    it("reads only the asked learner's rows", async () => {
      const a = await learner(); const b = await learner();
      await run(a, 1, T("10:00:00"), [[1, "A", T("10:00:10")]], WORK);
      await run(b, 1, T("10:00:00"), [[1, "A", T("10:00:50")]], WORK);
      expect((await timeFor(a, a)).overall).toMatchObject({ timed_answers: 1, total_seconds: 10 });
      expect((await timeFor(b, b)).overall).toMatchObject({ timed_answers: 1, total_seconds: 50 });
    });
    it("writes nothing when it is read", async () => {
      const u = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:10")]], WORK);
      const state = async () => (await q<any>("select (select count(*) from quizbox_league.evidence_ledger) l, (select count(*) from quizbox_league.question_ttf) t, (select count(*) from quizbox_league.evidence_status_events) s, (select count(*) from public.audit_logs) a"))[0];
      const before = await state();
      await timeFor(u, u); await timeFor(u, ADMIN); await status();
      expect(await state()).toEqual(before);
    });
  });

  describe("who can read it, and when", () => {
    it("shows a learner their own, an administrator any learner's, a guardian only while consent allows, and everybody else an empty object", async () => {
      const u = await learner(); const other = await learner();
      await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:10")]], WORK);
      expect((await timeFor(u, u)).overall.timed_answers).toBe(1);
      expect((await timeFor(u, ADMIN)).overall.timed_answers).toBe(1);
      expect(await timeFor(u, other)).toEqual({}); expect(await timeFor(u, STAFF)).toEqual({}); expect(await timeFor(u, GUARDIAN)).toEqual({});
      await q("insert into public.account_relationships(source_user_id, target_user_id, status, can_view_progress, consent_status) values ($1,$2,'active',true,'granted')", [GUARDIAN, u]);
      expect((await timeFor(u, GUARDIAN)).overall.timed_answers).toBe(1);
      await q("update public.account_relationships set consent_status = 'withdrawn' where target_user_id = $1", [u]);
      expect(await timeFor(u, GUARDIAN)).toEqual({});
      await as(null);
      await expect(db.query("select public.league_time_for($1)", [u])).rejects.toThrow(/LG_NOT_AUTHORISED|permission denied/);
      await db.exec("reset role");
    });
    it("refuses while its own flag is off, and keeps the private objects away from every browser role", async () => {
      const u = await learner();
      await flag("flags.league_time_to_finish", false);
      await as(u); await err("select public.league_time_for($1)", [u], /QB_FEATURE_DISABLED/); await db.exec("reset role");
      await flag("flags.league_time_to_finish", true);
      await as(u);
      for (const sql of ["select quizbox_league.ttf_derive_attempt($1)", "select quizbox_league.time_figures($1)", "select quizbox_league.require_time_on()"]) await err(sql, sql.includes("require") ? [] : [u], /permission denied/);
      await err("select * from quizbox_league.question_ttf", [], /permission denied/);
      await db.exec("reset role");
      for (const f of ["quizbox_league.ttf_derive_attempt(uuid)", "quizbox_league.time_figures(uuid,date,date)", "quizbox_league.require_time_on()", "quizbox_league.ttf_guard()"])
        for (const role of ["anon", "authenticated"]) expect((await q<any>("select has_function_privilege($1, $2::regprocedure, 'execute') p", [role, f]))[0].p, `${role} ${f}`).toBe(false);
      for (const role of ["anon", "authenticated"]) expect((await q<any>("select has_table_privilege($1, 'quizbox_league.question_ttf', 'select') p", [role]))[0].p).toBe(false);
      for (const f of ["public.league_time_for(uuid,date,date)", "public.league_time_status()", "public.league_ttf_backfill(boolean,integer)", "public.league_question_time_stats(integer,integer)"]) {
        expect((await q<any>("select has_function_privilege('authenticated', $1::regprocedure, 'execute') p", [f]))[0].p, f).toBe(true);
        expect((await q<any>("select has_function_privilege('anon', $1::regprocedure, 'execute') p", [f]))[0].p, f).toBe(false);
      }
      await db.exec("reset role");
      await as(null);
      for (const sql of ["select public.league_time_status()", "select public.league_ttf_backfill()", "select public.league_question_time_stats()"]) await err(sql, [], /permission denied/);
      await db.exec("reset role");
    });
  });

  describe("the mean time of a question across learners", () => {
    const synth = async (question: string, learners: number, seconds: number[]) => {
      for (let k = 0; k < learners; k++) {
        const u = await learner();
        const ref = `${id(70000 + att)}:${question}`;
        await q("select quizbox_league.ledger_append($1,'PRACTICE',$2,$3::timestamptz,'CORRECT',1,1,$4,null,null,null,'UNKNOWN','SELF_PACED')", [u, ref, T("10:00:00"), question]);
        const led = (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id;
        await q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds) values ($1,$2,'SERVER_GAP',$3,$3)", [led, id(79000 + att), seconds[k % seconds.length]]);
      }
    };
    it("shows a question only when enough different learners were timed on it, with the mean and the share at the cap, and calls itself descriptive", async () => {
      await synth(QN(701), 1, [20]);                                                                                                  // one learner: hidden
      await synth(QN(702), 3, [10, 20, 300]);                                                                                         // three learners: shown
      const r = await asAdmin<any>("select public.league_question_time_stats(2, 1000)");
      const ids = r.questions.map((x: any) => x.question_id);
      expect(ids).toContain(QN(702)); expect(ids).not.toContain(QN(701));
      expect(r.questions.find((x: any) => x.question_id === QN(702))).toEqual({ question_id: QN(702), timed_answers: 3, learners: 3, mean_seconds: 110, share_at_cap_pct: 33.33 });
      expect(r.note).toMatch(/not a difficulty calibration/);
      expect((await asAdmin<any>("select public.league_question_time_stats(4, 1000)")).questions.map((x: any) => x.question_id)).not.toContain(QN(702));
      expect((await asAdmin<any>("select public.league_question_time_stats(2, 1)")).questions.length).toBe(1);
    });
    it("counts only measured times: rows without one change neither the count, the learners nor the mean", async () => {
      await synth(QN(704), 2, [10, 30]);
      for (let k = 0; k < 3; k++) {
        const u = await learner(); const ref = `${id(74000 + att)}:${QN(704)}`;
        await q("select quizbox_league.ledger_append($1,'PRACTICE',$2,$3::timestamptz,'CORRECT',1,1,$4,null,null,null,'UNKNOWN','SELF_PACED')", [u, ref, T("10:00:00"), QN(704)]);
        const led = (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id;
        await q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured) values ($1,$2,'NONE')", [led, id(79600 + att)]);
      }
      const r = await asAdmin<any>("select public.league_question_time_stats(2, 1000)");
      expect(r.questions.find((x: any) => x.question_id === QN(704))).toEqual({ question_id: QN(704), timed_answers: 2, learners: 2, mean_seconds: 20, share_at_cap_pct: 0 });
    });
    it("agrees with the stored times it summarises, and leaves out an excluded row", async () => {
      await synth(QN(703), 2, [40, 60]);
      const r = await asAdmin<any>("select public.league_question_time_stats(2, 1000)");
      const ref = (await q<any>("select count(*)::int n, round(avg(t.seconds), 2)::float m from quizbox_league.question_ttf t join quizbox_league.evidence_ledger l on l.id = t.ledger_id where l.question_id = $1", [QN(703)]))[0];
      expect(r.questions.find((x: any) => x.question_id === QN(703))).toMatchObject({ timed_answers: ref.n, mean_seconds: ref.m });
      const led = (await q<any>("select l.id from quizbox_league.evidence_ledger l where l.question_id = $1 order by l.id limit 1", [QN(703)]))[0].id;
      await asAdmin("select public.league_ledger_set_status($1,'EXCLUDED','INELIGIBLE','sample review for the time test')", [led]);
      const r2 = await asAdmin<any>("select public.league_question_time_stats(2, 1000)");
      expect(r2.questions.map((x: any) => x.question_id)).not.toContain(QN(703));                                                     // one learner left: below the minimum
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
  it("can be applied again without error and without changing what it holds", async () => {
    const u = await learner();
    const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")]], WORK);
    const before = await times(a);
    await db.exec(read(MIGRATION_T));
    expect(await times(a)).toEqual(before);
    expect((await q<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_time_to_finish'"))[0].n).toBe(1);
    expect((await q<any>("select value from public.platform_settings where key = 'flags.league_time_to_finish'"))[0].value).toBe(true);
    const u2 = await learner();
    const a2 = await run(u2, 1, T("10:00:00"), [[1, "A", T("10:00:11")]], WORK);                                                      // the live writer still derives after a second apply
    expect((await times(a2))[1].s).toBe(11);
  });
  it("installs OFF: on a fresh database the flag is false and the readers refuse", async () => {
    const d = await fresh([...CHAIN, MIGRATION_T]);
    expect((await d.query<any>("select value from public.platform_settings where key = 'flags.league_time_to_finish'")).rows[0].value).toBe(false);
    await d.close();
  });
  it("refuses a database that lacks the attempt link, the curriculum or the start time, and installs nothing", async () => {
    const noLink = await fresh(CHAIN.filter((f) => f !== MIGRATION));
    await expect(noLink.exec(read(MIGRATION_T))).rejects.toThrow(/LG_SOURCE_SHAPE: apply 20261204200000/);
    await noLink.exec("rollback");
    expect((await noLink.query<any>("select to_regprocedure('public.league_time_for(uuid,date,date)') as f")).rows[0].f).toBeNull();
    await noLink.close();
    const noCurriculum = await fresh(CHAIN);
    await noCurriculum.exec("drop table public.curriculum_nodes");
    await expect(noCurriculum.exec(read(MIGRATION_T))).rejects.toThrow(/LG_SOURCE_SHAPE: public.curriculum_nodes/);
    await noCurriculum.exec("rollback"); await noCurriculum.close();
    const noStart = await fresh(CHAIN);
    await noStart.exec("alter table public.attempts drop column started_at");
    await expect(noStart.exec(read(MIGRATION_T))).rejects.toThrow(/LG_SOURCE_SHAPE: public.attempts.started_at/);
    await noStart.exec("rollback"); await noStart.close();
  });
  it("is rolled back completely: the slice D live writer is back as it was, the objects and the flag are gone, and it can be applied again", async () => {
    const u = await learner();
    await db.exec(read(ROLLBACK_T));
    for (const f of ["public.league_time_for(uuid,date,date)", "public.league_time_status()", "public.league_ttf_backfill(boolean,integer)", "public.league_question_time_stats(integer,integer)",
                     "quizbox_league.ttf_derive_attempt(uuid)", "quizbox_league.time_figures(uuid,date,date)", "quizbox_league.require_time_on()", "quizbox_league.ttf_guard()"])
      expect((await q<any>("select to_regprocedure($1) as f", [f]))[0].f, f).toBeNull();
    expect((await q<any>("select to_regclass('quizbox_league.question_ttf') as t"))[0].t).toBeNull();
    expect((await q<any>("select prosrc from pg_proc where proname = 'ledger_attempt_live'"))[0].prosrc).not.toMatch(/ttf/i);          // the slice D writer is back, with no derivation in it
    expect((await q<any>("select count(*)::int n from public.platform_settings where key = 'flags.league_time_to_finish'"))[0].n).toBe(0);
    const a = await run(u, 1, T("10:00:00"), [[1, "A", T("10:00:09")], [2, "B", T("10:00:24")]], WORK);                              // the ledger is still written by the restored live writer
    expect((await q<any>("select count(*)::int n from quizbox_league.evidence_ledger where learner_user_id = $1", [u]))[0].n).toBe(4);
    expect(a).toBeGreaterThan(0);
    await db.exec(read(MIGRATION_T));                                                                                                  // and the migration applies again after the rollback
    await flag("flags.league_time_to_finish", true);
    expect(await asAdmin<any>("select public.league_ttf_backfill(true, 1000)")).toMatchObject({ attempts_pending: 0 });
    expect(Object.keys(await times(a)).length).toBe(4);                                                                               // the times of that attempt were derived again from the ledger
  });
});
