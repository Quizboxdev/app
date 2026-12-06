import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";


// Academic League: the worked example behind docs/academic-league/ALGORITHM_GUIDE.md. The whole chain (Phase 01, the ledger, the adapters, the live writers, question families, the independence capture and
// unanswered questions) is applied unchanged on isolated PostgreSQL, two learners do two attempts, and the records the guide prints are read back and asserted. public.attempts, responses, assessments and the other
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
const METRICS = "supabase/migrations/20261204210000_league_descriptive_metrics.sql";
const TTF = "supabase/migrations/20261204220000_league_question_ttf.sql";
const POLICY = "supabase/migrations/20261204230000_league_scoring_policy.sql";
const ELIGIBILITY = "supabase/migrations/20261205010000_league_scoring_eligibility.sql";
const MASTERY = "supabase/migrations/20261205020000_league_subject_mastery.sql";
const INDICES = "supabase/migrations/20261205030000_league_scoring_indices.sql";
const RESULTS = "supabase/migrations/20261205040000_league_scoring_results.sql";
const REVIEW = "supabase/migrations/20261205050000_league_scoring_review.sql";
const DRILLDOWN = "supabase/migrations/20261205060000_league_curriculum_drilldown.sql";
const SUFFICIENCY = "supabase/migrations/20261205070000_league_curriculum_sufficiency.sql";
const DEFICIENCY = "supabase/migrations/20261205080000_league_curriculum_deficiency.sql";
const REMEDIATION = "supabase/migrations/20261205090000_league_curriculum_remediation.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, QUESTION_FAMILIES, REVISIONS, MIGRATION, METRICS, TTF, POLICY, ELIGIBILITY, MASTERY, INDICES, RESULTS, REVIEW, DRILLDOWN, SUFFICIENCY, DEFICIENCY, REMEDIATION];

const GH = id(1001);
const ADMIN = id(1), ADMIN2 = id(2), STAFF = id(11), GUARDIAN = id(12);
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
  create table public.class_memberships(id uuid primary key default gen_random_uuid(), class_id uuid, student_user_id uuid, status text default 'active', joined_at timestamptz default now());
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
  create table public.questions(id uuid primary key, curriculum_node_id uuid, duplicate_group_id text, status text default 'active', validation_status text default 'approved');
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create table public.assessments(id uuid primary key, reference_type text, competition_snapshot_id uuid);
  create table public.assessment_questions(id uuid primary key default gen_random_uuid(), assessment_id uuid, question_id uuid, marks_snapshot numeric default 1, question_version_snapshot integer);
  create table public.assignments(id uuid primary key, assessment_id uuid, mode text default 'ASSESSMENT', status text, published_at timestamptz, remediation_node_id uuid);
  create table public.assignment_targets(assignment_id uuid, membership_id uuid, status text);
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
const enrolment = (learner: string, school: string, level: string, from: string) => q(
  `insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,$4,$5,'VERIFIED','ADMIN')`, [learner, GH, school, level, from]);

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
  for (const f of CHAIN) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await seed();
  await flag("flags.league_hierarchy", true);
}, 60_000);
afterAll(async () => { await db.close(); });


// ---------------------------------------------------------------------------------------------------------------------------------- the worked example
// Two learners, one school, one academic period. Ama (B7, School A) does a teacher assignment worth 5 marks: question 1 right (2 marks), question 2 wrong, question 3 left blank, question 4 never reached.
// Kofi (B7, School A) does a self practice: question 1 right at first and then CHANGED after the feedback, question 2 right, questions 3 and 4 never reached.
// Every record the guide shows in section 12 is read from this run; if the SQL changes, this test fails and the guide must change with it.
const NAMES: Record<string, string> = {};
const name = (uuid: string, label: string) => { NAMES[uuid] = label; return uuid; };
const label = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (v instanceof Date) return v.toISOString().replace(".000Z", "Z");
  const s = String(v);
  return s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (m) => NAMES[m] ?? m);
};
const md = (rows: any[], cols: string[]) => [`| ${cols.join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${cols.map((c) => label(r[c])).join(" | ")} |`)].join("\n");
const out: string[] = [];
const emit = (title: string, text: string) => { out.push(`#### ${title}\n\n${text}\n`); };
const AMA = U(1), KOFI = U(2);

describe("the worked example in docs/academic-league/ALGORITHM_GUIDE.md", () => {
  beforeAll(async () => {
    name(AMA, "Ama"); name(KOFI, "Kofi"); name(GH, "Ghana"); name(SCHOOL_A, "School A"); name(ADMIN, "Administrator"); name(ADMIN2, "Second administrator");
    for (let n = 1; n <= 4; n++) { name(Q(n), `Q${n}`); name(NODE(n), `topic ${n}`); }
    name(AS(1), "assessment 1"); name(AS(3), "assessment 3"); name(ASG(1), "assignment 1"); name(AT(1), "attempt A1"); name(AT(2), "attempt K1");
    for (const [at, who] of [[1, "A1"], [2, "K1"]] as const) for (let n = 1; n <= 4; n++) name(R(at, n), `response ${who}-Q${n}`);
    await q("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2026',1,'2026-01-05','2026-04-03')", [GH]);
    await enrolment(AMA, SCHOOL_A, "B7", "2026-01-05");
    await enrolment(KOFI, SCHOOL_A, "B7", "2026-02-01");
    await q("update public.questions set duplicate_group_id = 'fractions-set-1' where id in ($1,$2)", [Q(2), Q(3)]);
    for (const k of ["flags.league_evidence_ledger", "flags.league_ledger_live_attempts", "flags.league_response_revisions", "flags.league_scoring_descriptive", "flags.league_time_to_finish", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_scoring_indices", "flags.league_scoring_results", "flags.league_scoring_review", "flags.league_curriculum_drilldown", "flags.league_curriculum_sufficiency", "flags.league_curriculum_deficiency", "flags.league_curriculum_remediation"]) await flag(k, true);
    await q("select pg_sleep(0.03)");
  }, 60_000);

  it("Ama: an assignment attempt becomes four ledger rows, two right or wrong and two unanswered, with her enrolment and the period copied on the evidence date", async () => {
    await setup(1, AMA, 1, [[1, "A", undefined, 7], [2, "B", undefined, 12], [3, null, undefined]], { assignment: ASG(1) });
    expect(await submit(AMA, 1)).toEqual({ ok: true, score: 2 });
    const rows = await q<any>(`select l.source_ref, l.source, l.occurred_at, l.question_id, l.outcome, l.marks_awarded, l.marks_available, l.response_seconds, l.independence, l.evidence_quality,
        l.institution_id, l.level_code, l.enrolment_verification, p.academic_year || ' T' || p.term as period
      from quizbox_league.evidence_ledger l left join quizbox_league.academic_periods p on p.id = l.period_id where l.learner_user_id = $1 order by l.question_id`, [AMA]);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => [r.outcome, Number(r.marks_awarded), Number(r.marks_available)])).toEqual([["CORRECT", 2, 2], ["INCORRECT", 0, 1], ["UNANSWERED", 0, 1], ["UNANSWERED", 0, 1]]);
    expect(rows.map((r) => r.independence)).toEqual(["UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN"]);                              // answered before the capture was switched on, or nothing observed
    expect(rows.every((r) => r.evidence_quality === "CONTROLLED" && r.source === "ASSIGNMENT" && r.level_code === "B7" && r.institution_id === SCHOOL_A)).toBe(true);
    expect(rows.map((r) => r.response_seconds)).toEqual([7, 12, null, null]);                                                   // the screen's own timer, as sent; none for a question not answered
    expect(rows.slice(0, 3).every((r) => r.period === "2026 T1")).toBe(true);                                                  // the answers were given on 2026-03-10, inside term 1
    expect(rows[3].period).toBeNull();                                                                                          // the missing question is dated by the submission (today), outside term 1
    emit("evidence_ledger, Ama's assignment attempt (columns shown; every row is also unique on source + source_ref)",
      md(rows, ["source_ref", "source", "occurred_at", "question_id", "outcome", "marks_awarded", "marks_available", "response_seconds", "independence", "evidence_quality", "institution_id", "level_code", "enrolment_verification", "period"]));
  });

  it("Kofi: a practice answer changed after feedback is kept as a revision and labelled ASSISTED; the untouched answer is INDEPENDENT", async () => {
    await q("select pg_sleep(0.03)");
    await setup(2, KOFI, 3, [[1, "A", undefined, 9], [2, "A", undefined, 15]]);
    await q("update public.responses set answered_at = now() where attempt_id = $1", [AT(2)]);
    await q("select pg_sleep(0.03)");
    await q("update public.responses set is_correct = true, marks_awarded = 1 where attempt_id = $1", [AT(2)]);                  // the instant feedback of a practice attempt grades the answer
    await q("update public.responses set selected_answer = 'B', is_correct = null where id = $1", [R(2, 1)]);                    // the learner answers question 1 again, which resets the grade
    await q("select pg_sleep(0.03)");
    const rev = await q<any>("select response_id, attempt_id, question_id, first_is_correct, revisions from quizbox_league.response_revisions");
    expect(rev).toHaveLength(1);
    emit("response_revisions (only a changed answer leaves a row)", md(rev, ["response_id", "attempt_id", "question_id", "first_is_correct", "revisions"]));
    expect(await submit(KOFI, 2)).toEqual({ ok: true, score: 1 });
    const rows = await q<any>(`select l.source_ref, l.source, l.question_id, l.outcome, l.marks_awarded, l.marks_available, l.independence, l.evidence_quality
      from quizbox_league.evidence_ledger l where l.learner_user_id = $1 order by l.question_id`, [KOFI]);
    expect(rows.map((r) => [r.outcome, r.independence])).toEqual([["INCORRECT", "ASSISTED"], ["CORRECT", "INDEPENDENT"], ["UNANSWERED", "UNKNOWN"], ["UNANSWERED", "UNKNOWN"]]);
    expect(rows.every((r) => r.source === "PRACTICE" && r.evidence_quality === "SELF_PACED")).toBe(true);
    emit("evidence_ledger, Kofi's practice attempt", md(rows, ["source_ref", "source", "question_id", "outcome", "marks_awarded", "marks_available", "independence", "evidence_quality"]));
  });

  it("the ledger is append-only: no edit, no delete, no truncate, and a repeat with different facts is refused", async () => {
    const one = (await q<any>("select id from quizbox_league.evidence_ledger order by created_at, id limit 1"))[0].id;
    await err("update quizbox_league.evidence_ledger set marks_awarded = 1 where id = $1", [one], /LG_LEDGER_IMMUTABLE/);
    await err("delete from quizbox_league.evidence_ledger where id = $1", [one], /LG_LEDGER_IMMUTABLE/);
    await err("truncate quizbox_league.evidence_status_events", [], /LG_LEDGER_IMMUTABLE/);                                    // emptying a table in one statement is refused too
    const r = (await q<any>("select * from quizbox_league.evidence_ledger where id = $1", [one]))[0];
    const append = (independence: string): [string, unknown[]] => ["select quizbox_league.ledger_append($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as res",
      [r.learner_user_id, r.source, r.source_ref, r.occurred_at, r.outcome, r.marks_awarded, r.marks_available, r.question_id, r.question_version_id, r.curriculum_node_id, r.response_seconds, independence, r.evidence_quality]];
    await err(...append(r.independence === "ASSISTED" ? "INDEPENDENT" : "ASSISTED"), /LG_LEDGER_CONFLICT/);                             // a retry that differs is refused, never merged
    const same = await q<any>(...append(r.independence));
    expect(same[0].res).toMatchObject({ id: one, created: false });                                                            // a retry returns the existing row and writes nothing
  });

  it("a review is a new status event, never an edit of the evidence", async () => {
    const target = (await q<any>("select id from quizbox_league.evidence_ledger where learner_user_id = $1 and outcome = 'CORRECT' limit 1", [KOFI]))[0].id;
    name(target, "ledger row K-Q2");
    await as(ADMIN);
    await rpc("select public.league_ledger_set_status($1,'FLAGGED','INELIGIBLE','Answer time under 1 second on a 40-word question, under review')", [target]);
    await rpc("select public.league_ledger_set_status($1,'CLEAR','ELIGIBLE','Reviewed: the learner had seen the question in class; time is plausible')", [target]);
    await db.exec("reset role");
    const events = await q<any>("select seq, ledger_id, integrity_status, eligibility, reason from quizbox_league.evidence_status_events order by seq");
    expect(events.map((e) => [e.integrity_status, e.eligibility])).toEqual([["FLAGGED", "INELIGIBLE"], ["CLEAR", "ELIGIBLE"]]);
    expect((await q<any>("select quizbox_league.ledger_status($1) as s", [target]))[0].s).toMatchObject({ integrity_status: "CLEAR", eligibility: "ELIGIBLE" });   // the latest event is the status
    emit("evidence_status_events (the latest event is the current status; none means UNREVIEWED and PENDING)", md(events, ["seq", "ledger_id", "integrity_status", "eligibility", "reason"]));
    const rows = await q<any>("select outcome, marks_awarded, marks_available, independence from quizbox_league.evidence_ledger where id = $1", [target]);
    expect(rows[0]).toMatchObject({ outcome: "CORRECT", independence: "INDEPENDENT" });                                         // the evidence row itself did not change
  });

  it("question families: two questions the bank groups as copies are one family; the others are their own family", async () => {
    const fam = await q<any>(`select l.learner_user_id, l.question_id, f.family_key from quizbox_league.evidence_with_family f join quizbox_league.evidence_ledger l on l.id = f.ledger_id
      where l.learner_user_id = $1 order by l.question_id`, [AMA]);
    expect(fam[1].family_key).toBe("fractions-set-1");
    expect(fam[2].family_key).toBe("fractions-set-1");
    expect(fam[0].family_key).toBe(`q:${Q(1)}`);
    emit("evidence_with_family (a view: computed when read, never stored)", md(fam, ["learner_user_id", "question_id", "family_key"]));
  });

  it("the link from a ledger row to its attempt, assessment and assignment", async () => {
    const link = await q<any>(`select e.source_ref, e.attempt_id, e.assessment_id, e.assignment_id, e.challenge_attempt_id from quizbox_league.evidence_with_attempt e
      where e.learner_user_id = $1 order by e.question_id`, [AMA]);
    expect(link.every((r) => r.attempt_id === AT(1) && r.assessment_id === AS(1) && r.assignment_id === ASG(1))).toBe(true);
    emit("evidence_with_attempt (a view)", md(link, ["source_ref", "attempt_id", "assessment_id", "assignment_id", "challenge_attempt_id"]));
  });

  it("descriptive metrics: the figures these rows support, as the learner reads them, with the marks behind every percentage", async () => {
    const figures = [];
    for (const [who, nm] of [[AMA, "Ama"], [KOFI, "Kofi"]] as const) {
      await as(who);
      const m = await rpc<any>("select public.league_metrics_for($1)", [who]);
      await db.exec("reset role");
      figures.push({ learner: nm, ...m.overall, ...Object.fromEntries(Object.entries(m.disclosure).map(([k, v]) => [`d_${k}`, v])) });
    }
    expect(figures.map((f) => [f.learner, f.rows, f.answered, f.correct, f.incorrect, f.unanswered, Number(f.marks_awarded), Number(f.marks_available), f.accuracy_pct, f.accuracy_answered_pct]))
      .toEqual([["Ama", 4, 2, 1, 1, 2, 2, 5, 40, 66.67], ["Kofi", 4, 2, 1, 1, 2, 1, 4, 25, 50]]);
    expect(figures.every((f) => f.unique_questions_answered === 2 && f.repeat_answers === 0 && f.active_days === 1 && f.sessions === 1)).toBe(true);
    emit("league_metrics_for(learner): the overall block (a learner calling it for themselves)", md(figures, ["learner", "rows", "answered", "correct", "incorrect", "unanswered", "marks_awarded", "marks_available", "accuracy_pct", "accuracy_answered_pct", "unique_questions_answered", "repeat_answers", "active_days", "sessions"]));
    emit("league_metrics_for(learner): what it discloses beside the figures", md(figures, ["learner", "d_rows_in_range", "d_excluded_rows", "d_flagged_rows", "d_rows_without_attempt_link"]));
  });

  it("time to finish: each answer's gap to the previous one, by the database clock, clamped to 1 to 300 seconds, and what a learner reads of it", async () => {
    const ESI = U(3);
    await enrolment(ESI, SCHOOL_A, "B7", "2026-01-05");
    await q("insert into public.attempts(id, assessment_id, assignment_id, student_user_id, status, started_at) values ($1,$2,$3,$4,'in_progress','2026-03-10T10:00:00Z')", [AT(3), AS(1), ASG(1), ESI]);
    const stamps: [number, string, number][] = [[1, "2026-03-10T10:00:09Z", 2], [2, "2026-03-10T10:00:24Z", 4], [3, "2026-03-10T10:06:24Z", 8]];            // question 4 is never reached
    for (const [qn, at, secs] of stamps)
      await q("insert into public.responses(id, attempt_id, assignment_id, question_id, selected_answer, response_seconds, answered_at) values ($1,$2,$3,$4,'A',$5,$6::timestamptz)", [R(3, qn), AT(3), ASG(1), Q(qn), secs, at]);
    expect(await submit(ESI, 3)).toMatchObject({ ok: true });
    const t = await q<any>(`select l.question_id, t.measured, t.seconds, t.raw_gap_seconds, t.client_seconds, t.floor_seconds, t.cap_seconds from quizbox_league.question_ttf t
      join quizbox_league.evidence_ledger l on l.id = t.ledger_id where t.attempt_id = $1 order by l.question_id`, [AT(3)]);
    const rows = t.map((r) => ({ question: `Q${[1, 2, 3, 4].find((k) => Q(k) === r.question_id)}`, ...r }));
    expect(rows.map((r) => [r.question, r.measured, r.seconds, r.raw_gap_seconds, r.client_seconds])).toEqual([["Q1", "SERVER_GAP", 9, 9, 2], ["Q2", "SERVER_GAP", 15, 15, 4], ["Q3", "SERVER_GAP", 300, 360, 8], ["Q4", "NONE", null, null, null]]);
    emit("question_ttf, Esi's assignment attempt (one row per ledger row; Q3's gap of 360 s is stored as 300 and the raw gap is kept; Q4 was never reached)", md(rows, ["question", "measured", "seconds", "raw_gap_seconds", "client_seconds", "floor_seconds", "cap_seconds"]));
    await as(ESI);
    const f = await rpc<any>("select public.league_time_for($1)", [ESI]);
    await db.exec("reset role");
    expect(f.overall).toEqual({ timed_answers: 3, total_seconds: 324, mean_seconds: 108, median_seconds: 15 });
    const one = { learner: "Esi", ...f.overall, at_cap: f.disclosure.at_cap, at_floor: f.disclosure.at_floor, unanswered_rows: f.disclosure.unanswered_rows, answered_without_time: f.disclosure.answered_without_time };
    emit("league_time_for(learner): what Esi reads of it", md([one], ["learner", "timed_answers", "total_seconds", "mean_seconds", "median_seconds", "at_cap", "at_floor", "unanswered_rows", "answered_without_time"]));
  });

  it("scoring policy: a draft, a dry run, a refused self-approval, a second administrator's approval, and which version applies on which day", async () => {
    await q("insert into public.profiles(id, role, status) values ($1,'admin','active')", [ADMIN2]);
    const today: string = (await q<any>("select ((now() at time zone 'UTC')::date)::text as d"))[0].d;
    const day = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const MATHS = id(9800), ENGLISH = id(9801);
    await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'),($2,null,'subject','English')", [MATHS, ENGLISH]);
    name(MATHS, "Mathematics"); name(ENGLISH, "English");
    for (let n = 1; n <= 8; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [id(9810 + n), MATHS, `Maths topic ${n}`]);
    for (let n = 1; n <= 3; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [id(9830 + n), ENGLISH, `English topic ${n}`]);
    const call = async (user: string, sql: string, params: unknown[] = []) => { await as(user); try { return await rpc<any>(sql, params); } finally { await db.exec("reset role"); } };
    const params = { level_codes: ["B7"], required_subjects: [{ subject_node_id: MATHS, weight: 50 }, { subject_node_id: ENGLISH, weight: 50 }] };
    const policy = (await call(ADMIN, "select public.league_policy_create($1,'quizbox-subject','QuizBox subject formula')", [GH])).policy_id as string;
    const v1 = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,'first draft')", [policy, JSON.stringify(params), day(7)]);
    const dry = await call(ADMIN2, "select public.league_policy_dry_run($1)", [v1.version_id]);
    expect(dry.problems).toEqual([]);
    expect(dry.subjects.map((s: any) => [s.title, s.weight, s.topics, s.quota_per_topic, s.remainder])).toEqual([["Mathematics", 50, 8, 6, 2], ["English", 50, 3, 16, 2]]);
    emit("league_policy_dry_run(version): what approval would check, for a draft of two subjects (nothing is written)", md(dry.subjects, ["title", "weight", "topics", "quota_per_topic", "remainder"]));
    await as(ADMIN);
    await expect(db.query("select public.league_policy_approve($1,null)", [v1.version_id])).rejects.toThrow(/LG_SELF_APPROVAL/);                // the administrator who drafted it cannot approve it
    await db.exec("reset role");
    const a1 = await call(ADMIN2, "select public.league_policy_approve($1,'agreed with the curriculum team')", [v1.version_id]);
    const stored = (await q<any>("select parameters::text as t, effective_from::text as d, content_hash as h from quizbox_league.scoring_policy_versions where id = $1", [v1.version_id]))[0];
    expect(a1.content_hash).toBe(stored.h);
    expect(stored.h).toMatch(/^[0-9a-f]{64}$/);
    const v2 = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify({ ...params, score_decimals: 1 }), day(30)]);
    await call(ADMIN2, "select public.league_policy_approve($1,null)", [v2.version_id]);
    const events = await call(ADMIN, "select public.league_policy_events($1)", [policy]);
    emit("scoring_policy_events: who did what, in order", md(events.map((e: any) => ({ event: e.event, actor_user_id: e.actor_user_id, note: e.note })).slice(0, 3), ["event", "actor_user_id", "note"]));
    const applies: any[] = [];
    for (const [offset, text] of [[0, "today"], [6, "today + 6 days"], [7, "today + 7 days"], [29, "today + 29 days"], [30, "today + 30 days"]] as const) {
      const r = await call(ADMIN, "select public.league_policy_active($1,'quizbox-subject',$2::date)", [GH, day(offset)]);
      applies.push({ on: text, version: r ? `version ${r.version_no}` : "none", score_decimals: r ? r.parameters.score_decimals : "null" });
    }
    expect(applies.map((a) => [a.version, a.score_decimals])).toEqual([["none", "null"], ["none", "null"], ["version 1", 2], ["version 1", 2], ["version 2", 1]]);
    emit("league_policy_active(market, code, date): the version that applies on a day (version 1 takes effect on day 7, version 2 on day 30)", md(applies, ["on", "version", "score_decimals"]));
  });

  it("eligibility: the same eight answers under the default rules and under a version that also counts practice and accepts unknown independence before a date", async () => {
    const today: string = (await q<any>("select ((now() at time zone 'UTC')::date)::text as d"))[0].d;
    const MATHS = id(9800), ENGLISH = id(9801);
    const call = async (user: string, sql: string, params: unknown[] = []) => { await as(user); try { return await rpc<any>(sql, params); } finally { await db.exec("reset role"); } };
    const mk = async (code: string, extra: Record<string, unknown>) => {
      const pol = (await call(ADMIN, "select public.league_policy_create($1,$2,$2)", [GH, code])).policy_id as string;
      const v = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [pol, JSON.stringify({ level_codes: ["B7"], required_subjects: [{ subject_node_id: MATHS, weight: 50 }, { subject_node_id: ENGLISH, weight: 50 }], ...extra }), today]);
      await call(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]);
      return v.version_id as string;
    };
    const wide = { counted_evidence: [{ source: "ASSIGNMENT", quality: "CONTROLLED" }, { source: "MOCK", quality: "SELF_PACED" }, { source: "SPONSOR", quality: "COMPETITION" }, { source: "PRACTICE", quality: "SELF_PACED" }], unknown_independence_before: "2099-12-31" };
    const v1 = await mk("elig-default", {}); const v2 = await mk("elig-wide", wide);
    const show = async (version: string) => {
      const rows: any[] = [];
      for (const [who, learner] of [["Ama", AMA], ["Kofi", KOFI]] as const) {
        const r = await call(ADMIN, "select public.league_eligibility_preview($1,$2,null,200)", [version, learner]);
        expect(r.problems).toEqual([]);
        for (const x of r.rows) rows.push({ learner: who, source: x.source, question: x.question_id, outcome: x.outcome, independence: x.independence, verdict: x.reason ?? "COUNTED" });
      }
      return rows.sort((a, c) => a.learner.localeCompare(c.learner) || (NAMES[a.question] ?? "").localeCompare(NAMES[c.question] ?? ""));
    };
    const cols = ["learner", "source", "question", "outcome", "independence", "verdict"];
    const a = await show(v1);
    expect(a).toHaveLength(8);
    expect(a.filter((r) => r.learner === "Ama").map((r) => r.verdict)).toEqual(["INDEPENDENCE_UNKNOWN", "INDEPENDENCE_UNKNOWN", "INDEPENDENCE_UNKNOWN", "INDEPENDENCE_UNKNOWN"]);   // nothing was recorded as independent yet
    expect(a.filter((r) => r.learner === "Kofi").map((r) => r.verdict)).toEqual(["SOURCE_NOT_COUNTED", "SOURCE_NOT_COUNTED", "SOURCE_NOT_COUNTED", "SOURCE_NOT_COUNTED"]);   // practice does not count by default
    emit("league_eligibility_preview(version, learner): the eight answers under the DEFAULT rules (assignments, mock exams and sponsor competitions; independent only; verified enrolments)", md(a, cols));
    const c = await show(v2);
    expect(c.filter((r) => r.learner === "Ama").map((r) => r.verdict)).toEqual(["COUNTED", "COUNTED", "REPEAT_IN_FAMILY", "COUNTED"]);   // Q3 is a copy of Q2 and Q2 was answered
    expect(c.filter((r) => r.learner === "Kofi").map((r) => r.verdict)).toEqual(["ASSISTED_EVIDENCE", "COUNTED", "REPEAT_IN_FAMILY", "COUNTED"]);
    emit("league_eligibility_preview(version, learner): the same answers under a version that also counts practice and accepts unknown independence before 2099-12-31", md(c, cols));
    const params = (await q<any>("select parameters from quizbox_league.scoring_policy_versions where id = $1", [v2]))[0].parameters;
    const shown = [
      { key: "counted_evidence", value: params.counted_evidence.map((e: any) => `${e.source}/${e.quality}`).join(", ") },
      { key: "unknown_independence_before", value: params.unknown_independence_before },
      { key: "accepted_enrolment_verification", value: params.accepted_enrolment_verification.join(", ") },
      { key: "repeat_rule", value: params.repeat_rule }];
    emit("the four eligibility parameters of that version", md(shown, ["key", "value"]));
  });

  it("subject mastery and QMI: a blueprint of 8 questions, three learners, and what each reads", async () => {
    const today: string = (await q<any>("select ((now() at time zone 'UTC')::date)::text as d"))[0].d;
    const call = async (user: string, sql: string, params: unknown[] = []) => { await as(user); try { return await rpc<any>(sql, params); } finally { await db.exec("reset role"); } };
    const MS = id(9900), ES = id(9901), MT = ["", id(9911), id(9912), id(9913), id(9914)], ET = ["", id(9921), id(9922), id(9923)];
    await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'),($2,null,'subject','English')", [MS, ES]);
    for (let n = 1; n <= 4; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [MT[n], MS, ["", "Number", "Algebra", "Geometry", "Data"][n]]);
    for (let n = 1; n <= 3; n++) await q("insert into public.curriculum_nodes values ($1,$2,'topic',$3)", [ET[n], ES, ["", "Reading", "Grammar", "Writing"][n]]);
    let bq = 0;
    const bank = async (node: string, n: number) => { for (let i = 0; i < n; i++) { bq += 1; await q("insert into public.questions(id, curriculum_node_id) values ($1,$2)", [id(30000 + bq), node]); } };
    for (let n = 1; n <= 4; n++) await bank(MT[n], 3);
    await bank(ET[1], 5); await bank(ET[2], 4); await bank(ET[3], 2);
    const ESI = U(11), YAW = U(12), EFUA = U(13);
    name(ESI, "Esi"); name(YAW, "Yaw"); name(EFUA, "Efua");
    for (const l of [ESI, YAW, EFUA]) { await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [l, GH]); await enrolment(l, SCHOOL_A, "B7", "2026-01-05"); }
    let k = 0;
    const give = async (learner: string, node: string, pattern: string, secs?: number) => {
      for (let i = 0; i < pattern.length; i++) {
        k += 1; const qid = id(31000 + k), ref = `mastery-${k}`;
        await q("insert into public.questions(id) values ($1)", [qid]);
        const outcome = ({ C: "CORRECT", W: "INCORRECT", U: "UNANSWERED" } as Record<string, string>)[pattern[i]];
        await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,'INDEPENDENT','CONTROLLED')",
          [learner, ref, new Date(Date.UTC(2026, 1, 10, 10, i)).toISOString(), outcome, outcome === "CORRECT" ? 1 : 0, qid, node]);
        if (secs !== undefined && outcome !== "UNANSWERED") {
          const lid = (await q<any>("select id from quizbox_league.evidence_ledger where source_ref = $1", [ref]))[0].id;
          await q("insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds, floor_seconds, cap_seconds) values ($1,$2,'SERVER_GAP',$3,$3,1,300)", [lid, id(1), secs]);
        }
      }
    };
    await give(ESI, MT[1], "WCC", 20); await give(ESI, MT[2], "CC", 20); await give(ESI, MT[3], "CW", 20); await give(ESI, MT[4], "CC", 20);
    await give(ESI, ET[1], "CCC", 30); await give(ESI, ET[2], "CCW", 30); await give(ESI, ET[3], "CW", 30);
    for (let n = 1; n <= 4; n++) await give(YAW, MT[n], "CC");
    await give(EFUA, MT[1], "CC"); await give(EFUA, MT[2], "C"); await give(EFUA, MT[3], "W");
    const pol = (await call(ADMIN, "select public.league_policy_create($1,'mastery-sample','Mastery sample')", [GH])).policy_id as string;
    const v = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [pol, JSON.stringify({ sample_cap: 8, level_codes: ["B7"], required_subjects: [{ subject_node_id: MS, weight: 60 }, { subject_node_id: ES, weight: 40 }] }), today]);
    await call(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]);
    const bp = await call(ADMIN, "select public.league_mastery_blueprint($1)", [v.version_id]);
    expect(bp.problems).toEqual([]);
    const rowsB = bp.subjects.flatMap((s: any) => s.topic_detail.map((t: any) => ({ subject: s.title, weight: s.weight, topic: t.title, bank_families: t.bank_families, quota: t.quota })));
    expect(rowsB.map((r: any) => r.quota)).toEqual([2, 2, 2, 2, 3, 3, 2]);   // Mathematics 2 each; English: Grammar 3, Reading 3, Writing 2
    emit("league_mastery_blueprint(version): the topics of each required subject and the quota of each, for a sample of 8 (English: 8 over 3 topics is 3, 3 and 2; the remainder goes to the topics with the most questions in the bank)", md(rowsB, ["subject", "weight", "topic", "bank_families", "quota"]));
    const read = async (learner: string) => call(ADMIN, "select public.league_mastery_preview($1,$2,null)", [v.version_id, learner]);
    const [esi, yaw, efua] = [await read(ESI), await read(YAW), await read(EFUA)];
    const sub = (r: any, t: string) => r.subjects.find((s: any) => s.title === t);
    expect(sub(esi, "Mathematics")).toMatchObject({ status: "OFFICIAL", mastery: 87.5 }); expect(sub(esi, "English")).toMatchObject({ status: "OFFICIAL", mastery: 75 });
    expect(esi.qmi).toMatchObject({ status: "OFFICIAL", value: 82.5, total_seconds: 400 });
    expect(yaw.qmi).toMatchObject({ status: "PROVISIONAL", value: null }); expect(sub(efua, "Mathematics")).toMatchObject({ status: "PROVISIONAL", accuracy_pct: 75, counted_questions: 4, topics_covered: 3 });
    const subjRows = [] as any[];
    for (const [who, r] of [["Esi", esi], ["Yaw", yaw], ["Efua", efua]] as const) for (const s of r.subjects) subjRows.push({ learner: who, subject: s.title, weight: s.weight, status: s.status, mastery: s.mastery, accuracy_pct: s.accuracy_pct, counted: `${s.counted_questions} of ${s.required_questions}`, coverage_pct: s.coverage_pct, topics: `${s.topics_covered} of ${s.topics}`, seconds: s.time.total_seconds });
    emit("league_mastery_preview(version, learner): each learner's subjects (mastery is empty unless the subject is OFFICIAL; the accuracy and the counts are always shown)", md(subjRows, ["learner", "subject", "weight", "status", "mastery", "accuracy_pct", "counted", "coverage_pct", "topics", "seconds"]));
    const missing = (r: any) => r.qmi.missing_subjects.map((id_: string) => r.subjects.find((s: any) => s.subject_node_id === id_).title).join(", ") || "none";
    emit("the QuizBox Mastery Index of each learner (official only when every required subject is OFFICIAL and the weights add to 100)", md([esi, yaw, efua].map((r, i) => ({ learner: ["Esi", "Yaw", "Efua"][i], status: r.qmi.status, value: r.qmi.value, weights_sum: r.qmi.weights_sum, missing: missing(r), total_seconds: r.qmi.total_seconds })), ["learner", "status", "value", "weights_sum", "missing", "total_seconds"]));
    emit("where each learner's rows went (Esi's first answer in Number was wrong and older, so only the latest two of her three answers there are in the sample)", md([esi, yaw, efua].map((r, i) => ({ learner: ["Esi", "Yaw", "Efua"][i], ...r.evidence })), ["learner", "rows", "eligible", "in_sample", "over_quota", "not_in_a_required_topic", "not_eligible"]));
  });

  it("indices and stored results: the four indices of three learners, growth between two periods, and what is stored, revised and ranked", async () => {
    const today: string = (await q<any>("select ((now() at time zone 'UTC')::date)::text as d"))[0].d;
    const call = async (user: string, sql: string, params: unknown[] = []) => { await as(user); try { return await rpc<any>(sql, params); } finally { await db.exec("reset role"); } };
    const MS = id(9900), ES = id(9901), MT = ["", id(9911), id(9912), id(9913), id(9914)], ET = ["", id(9921), id(9922), id(9923)];
    const ESI = U(11), YAW = U(12), EFUA = U(13), KWAME = U(14);
    name(KWAME, "Kwame");
    await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [KWAME, GH]); await enrolment(KWAME, SCHOOL_A, "B7", "2026-01-05");
    const P1 = (await q<any>("select id from quizbox_league.academic_periods where academic_year = '2026' and term = 1"))[0].id as string;
    const P2 = (await q<any>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2026',2,'2026-09-01','2026-12-15') returning id", [GH]))[0].id as string;
    name(P1, "term 1"); name(P2, "term 2");
    let k = 0;
    // Answers to a topic, one minute apart from the start of a day: C right, W wrong
    const give = async (learner: string, node: string, pattern: string, o: { source?: string; day?: [number, number] } = {}) => {
      const [month, day] = o.day ?? [1, 10];
      for (let i = 0; i < pattern.length; i++) {
        k += 1; const qid = id(32000 + k), ref = `indices-${k}`, source = o.source ?? "ASSIGNMENT";
        await q("insert into public.questions(id) values ($1)", [qid]);
        const outcome = pattern[i] === "C" ? "CORRECT" : "INCORRECT";
        await q("select quizbox_league.ledger_append($1::uuid,$2,$3,$4::timestamptz,$5,$6::numeric,1,$7::uuid,null,$8::uuid,null,'INDEPENDENT',$9)",
          [learner, source, ref, new Date(Date.UTC(2026, month, day, 10, i)).toISOString(), outcome, outcome === "CORRECT" ? 1 : 0, qid, node, source === "PRACTICE" ? "SELF_PACED" : source === "ASSIGNMENT" ? "CONTROLLED" : "COMPETITION"]);
      }
    };
    // practice (Esi): Mathematics 6 of 8, English 4 of 8. Competition (Yaw, a school competition): Mathematics 8 of 8, English 7 of 8.
    for (const [n, p] of [[1, "CC"], [2, "CC"], [3, "CC"], [4, "WW"]] as const) await give(ESI, MT[n], p, { source: "PRACTICE" });
    for (const [n, p] of [[1, "CCW"], [2, "CWW"], [3, "CW"]] as const) await give(ESI, ET[n], p, { source: "PRACTICE" });
    for (let n = 1; n <= 4; n++) await give(YAW, MT[n], "CC", { source: "INTERSCHOOL" });
    for (const [n, p] of [[1, "CCC"], [2, "CCC"], [3, "CW"]] as const) await give(YAW, ET[n], p, { source: "INTERSCHOOL" });
    // a second term: Esi answers every Mathematics question right; Kwame answers all right in both terms but moves from B7 to B8 between them
    for (let n = 1; n <= 4; n++) { await give(ESI, MT[n], "CC", { day: [9, 5] }); await give(KWAME, MT[n], "CC"); }
    await q("update quizbox_league.learner_enrolments set valid_to = '2026-06-01', end_reason = 'PROMOTION', ended_by = $2, ended_at = now() where learner_user_id = $1 and valid_to is null", [KWAME, ADMIN]);
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B8','2026-06-01','VERIFIED','ADMIN')", [KWAME, GH, SCHOOL_A]);
    for (let n = 1; n <= 4; n++) await give(KWAME, MT[n], "CC", { day: [9, 5] });   // the evidence snapshots the enrolment of its own date: these are B8 answers
    const approved = async (code: string, params: unknown) => {
      const pol = (await call(ADMIN, "select public.league_policy_create($1,$2,$2)", [GH, code])).policy_id as string;
      const v = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [pol, JSON.stringify(params), today]);
      await call(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]); return v.version_id as string;
    };
    const main = await approved("indices-sample", { sample_cap: 8, level_codes: ["B7"], required_subjects: [{ subject_node_id: MS, weight: 60 }, { subject_node_id: ES, weight: 40 }] });
    const grow = await approved("growth-sample", { sample_cap: 8, level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MS, weight: 100 }] });
    const shown = (d: any) => `${d.status} ${d.value ?? "none"}`;
    const idx = async (learner: string) => (await call(ADMIN, "select public.league_indices_preview($1,$2,$3)", [main, learner, P1])).indices;
    const [esi, yaw, efua] = [await idx(ESI), await idx(YAW), await idx(EFUA)];
    expect(esi.QMI).toMatchObject({ status: "OFFICIAL", value: 82.5 }); expect(esi.QPI).toMatchObject({ status: "OFFICIAL", value: 65 }); expect(esi.QCOI).toMatchObject({ status: "OFFICIAL", value: 100 });
    expect(yaw.QCI).toMatchObject({ status: "OFFICIAL", value: 95 }); expect(yaw.QCOI).toMatchObject({ status: "OFFICIAL", value: 60 }); expect(efua.QCOI).toMatchObject({ status: "OFFICIAL", value: 30 });
    emit("league_indices_preview(version, learner, period): the four indices of each learner in term 1 (each reads its own evidence: assignments for QMI, practice for QPI, competitions for QCI; QCOI is coverage of the QMI evidence)",
      md([ESI, YAW, EFUA].map((l, i) => { const x = [esi, yaw, efua][i]; return { learner: ["Esi", "Yaw", "Efua"][i], QMI: shown(x.QMI), QPI: shown(x.QPI), QCI: shown(x.QCI), QCOI: shown(x.QCOI), l }; }), ["learner", "QMI", "QPI", "QCI", "QCOI"]));
    const g = async (learner: string) => call(ADMIN, "select public.league_growth_preview($1,$2,$3,$4)", [grow, learner, P1, P2]);
    const [gEsi, gYaw, gKwame] = [await g(ESI), await g(YAW), await g(KWAME)];
    expect(gEsi).toMatchObject({ status: "OFFICIAL", value: 12.5 }); expect(gYaw).toMatchObject({ status: "PROVISIONAL", reason: "CURRENT_NOT_OFFICIAL" }); expect(gKwame).toMatchObject({ status: "REFUSED", reason: "LEVEL_NOT_COMPARABLE", value: null });
    emit("league_growth_preview(version, learner, term 1, term 2): growth in percentage points for the Mathematics-only policy, and the comparisons that are refused",
      md([["Esi", gEsi], ["Yaw", gYaw], ["Kwame", gKwame]].map(([who, r]: any) => ({ learner: who, status: r.status, reason: r.reason ?? "none", value: r.value, term_1: r.baseline.value ?? "none", term_2: r.current.value ?? "none", level_term_1: r.baseline.levels.join(", ") || "none", level_term_2: r.current.levels.join(", ") || "none" })),
        ["learner", "status", "reason", "value", "term_1", "term_2", "level_term_1", "level_term_2"]));
    // stored results: Esi, Yaw and Efua are worked out and stored; a later answer changes Esi's QMI and needs a reason
    const stored: any[] = [];
    for (const l of [ESI, YAW, EFUA]) await call(ADMIN, "select public.league_results_compute($1,$2,null,$3,null)", [main, P1, l]);
    for (const l of [ESI, YAW, EFUA]) for (const r of await call(ADMIN, "select public.league_results_read($1,$2,$3,null,null,false)", [main, P1, l])) stored.push({ learner: label(l), index: r.index, revision_no: r.revision_no, status: r.status, value: r.value, total_seconds: r.total_seconds });
    expect(stored).toHaveLength(12);
    emit("league_results_read(version, term 1, learner): what was stored for each learner, revision 1 (the value, the time and the date are the ranking keys; Yaw and Efua have no QMI figure yet)", md(stored, ["learner", "index", "revision_no", "status", "value", "total_seconds"]));
    const again = await call(ADMIN, "select public.league_results_compute($1,$2,null,$3,null)", [main, P1, ESI]);
    expect(again).toMatchObject({ inserted: 0, unchanged: 4 });
    await give(ESI, MT[4], "WW", { day: [1, 11] });   // two later wrong answers in the last Mathematics topic replace her two latest there
    await as(ADMIN); try { await expect(db.query("select public.league_results_compute($1,$2,null,$3,null)", [main, P1, ESI])).rejects.toThrow(/LG_REASON_REQUIRED/); } finally { await db.exec("reset role"); }
    const rev = await call(ADMIN, "select public.league_results_compute($1,$2,null,$3,'two later answers in Number were added')", [main, P1, ESI]);
    expect(rev).toMatchObject({ inserted: 2, unchanged: 2 });
    const hist = (await call(ADMIN, "select public.league_results_read($1,$2,$3,'QMI',null,true)", [main, P1, ESI])) as any[];
    expect(hist.map((r) => r.value)).toEqual([82.5, 67.5]);
    emit("league_results_read(version, term 1, Esi, QMI, history): a changed input is a new revision with its reason; revision 1 stays", md(hist.map((r) => ({ revision_no: r.revision_no, value: r.value, reason: r.reason ?? "none" })), ["revision_no", "value", "reason"]));
    const ord = (await call(ADMIN, "select public.league_results_order($1,$2,'QCOI',null)", [main, P1])) as any[];
    expect(ord.map((r) => r.value)).toEqual([100, 60, 30]);
    emit("league_results_order(version, term 1, QCOI): the stored official results in ranking order (QCOI has no time, so equal values share a rank)", md(ord.map((r) => ({ rank: r.rank, learner: label(r.learner_user_id), value: r.value, shared: r.shared })), ["rank", "learner", "value", "shared"]));
    expect(await call(ADMIN, "select public.league_results_verify($1,$2,null,null)", [main, P1])).toMatchObject({ checked: 12, same: 12, differ: 0 });
    // the dry run: what working the period out would do, counts only
    const dry = await call(ADMIN, "select public.league_scoring_dry_run($1,$2,null,null)", [main, P1]);
    const counts = (r: any) => Object.entries(r.indices).map(([code, c]: any) => ({ index: code, learners: c.learners, official: c.official, provisional: c.provisional, counted_answers: c.counted_answers, untimed_answers: c.untimed_answers ?? "n/a" }));
    emit("league_scoring_dry_run(version, term 1): the counts for the four indices of every learner with evidence in term 1 (counts only: no learner and no figure of a learner; the last column counts the counted answers that have no stored time, and QCOI carries no time)", md(counts(dry), ["index", "learners", "official", "provisional", "counted_answers", "untimed_answers"]));
    emit("league_scoring_dry_run(version, term 1): what storing now would do (Esi, Yaw and Efua are already stored and unchanged, so the other three learners would each get four new results)", md([{ ...dry.would_store, learners_total: dry.learners_total }], ["learners_total", "new", "revised", "unchanged", "not_stored", "needs_reason"]));
    const dryGrowth = await call(ADMIN, "select public.league_scoring_dry_run($1,$2,$3,null)", [grow, P2, P1]);
    emit("league_scoring_dry_run(version, term 2, term 1): the growth counts and why some are not official (each reason is a count of learners)", md([{ learners: dryGrowth.indices.QGI.learners, official: dryGrowth.indices.QGI.official, provisional: dryGrowth.indices.QGI.provisional, refused: dryGrowth.indices.QGI.refused, reasons: Object.entries(dryGrowth.indices.QGI.reason_counts).map(([r, n]) => `${r} ${n}`).join(", "), would_store_new: dryGrowth.would_store.new, would_store_not_stored: dryGrowth.would_store.not_stored }], ["learners", "official", "provisional", "refused", "reasons", "would_store_new", "would_store_not_stored"]));
    expect(dry.writes_nothing).toBe(true); expect(JSON.stringify(dry)).not.toContain(ESI);
  });

  it("curriculum drill-down: one learner down a subject, level by level, to the learning indicator, and the shape of the curriculum", async () => {
    const today: string = (await q<any>("select ((now() at time zone 'UTC')::date)::text as d"))[0].d;
    const call = async (user: string, sql: string, params: unknown[] = []) => { await as(user); try { return await rpc<any>(sql, params); } finally { await db.exec("reset role"); } };
    const SC = id(9950), STR = id(9951), SUB = id(9952), TOP = id(9953), IND1 = id(9954), IND2 = id(9955);
    await q("insert into public.curriculum_nodes values ($1,null,'subject','Science'),($2,$1,'strand','Living things'),($3,$2,'sub_strand','Plants'),($4,$3,'topic','Photosynthesis'),($5,$4,'learning_indicator','Names the inputs'),($6,$4,'learning_indicator','Explains the process')", [SC, STR, SUB, TOP, IND1, IND2]);
    for (let i = 0; i < 3; i++) await q("insert into public.questions(id, curriculum_node_id) values ($1,$2)", [id(33000 + i), TOP]);
    const ESI = U(11);
    const P1 = (await q<any>("select id from quizbox_league.academic_periods where academic_year = '2026' and term = 1"))[0].id as string;
    let k = 0;
    const give = async (node: string, pattern: string) => {
      for (let i = 0; i < pattern.length; i++) {
        k += 1; const qid = id(33100 + k);
        await q("insert into public.questions(id) values ($1)", [qid]);
        await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,'INDEPENDENT','CONTROLLED')",
          [ESI, `drill-${k}`, new Date(Date.UTC(2026, 1, 12, 10, k)).toISOString(), pattern[i] === "C" ? "CORRECT" : "INCORRECT", pattern[i] === "C" ? 1 : 0, qid, node]);
      }
    };
    await give(IND1, "CCW"); await give(IND2, "W"); await give(TOP, "C");
    const firstQ = (await q<any>("select question_id from quizbox_league.evidence_ledger where source_ref = 'drill-1'"))[0].question_id as string;
    await q("insert into quizbox_league.question_indicator_links(question_id, node_id) values ($1,$2)", [firstQ, IND2]);
    const pol = (await call(ADMIN, "select public.league_policy_create($1,'drilldown-sample','Drill-down sample')", [GH])).policy_id as string;
    const v = await call(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [pol, JSON.stringify({ sample_cap: 4, level_codes: ["B7"], required_subjects: [{ subject_node_id: SC, weight: 100 }] }), today]);
    await call(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]);
    const dd = (node: string | null) => call(ADMIN, "select public.league_curriculum_drilldown($1,$2,$3,$4,100)", [v.version_id, ESI, P1, node]);
    const root = await dd(null);
    expect(root.reconciles).toBe(true);
    emit("league_curriculum_drilldown(version, Esi, term 1): the top level, one row per required subject (the sample is 4 questions in one topic, so all four of her answers on or under it are in the sample)",
      md(root.children.map((c: any) => ({ subject: c.title, answers: c.total.answers, eligible: c.total.eligible, in_sample: c.total.in_sample, eligible_marks: c.total.eligible_marks_awarded, eligible_accuracy_pct: c.total.eligible_accuracy_pct, reconciles: root.reconciles })), ["subject", "answers", "eligible", "in_sample", "eligible_marks", "eligible_accuracy_pct", "reconciles"]));
    const walk: any[] = [];
    const down = async (node: string, depth: number) => {
      const r = await dd(node); expect(r.reconciles).toBe(true);
      for (const c of r.children) { walk.push({ node: `${"> ".repeat(depth)}${c.title}`, type: c.node_type, answers: c.total.answers, eligible: c.total.eligible, in_sample: c.total.in_sample, eligible_accuracy_pct: c.total.eligible_accuracy_pct ?? "no evidence", reconciles: true }); await down(c.node_id, depth + 1); }
    };
    const sci = root.children[0].total;
    walk.push({ node: "Science", type: "subject", answers: sci.answers, eligible: sci.eligible, in_sample: sci.in_sample, eligible_accuracy_pct: sci.eligible_accuracy_pct, reconciles: root.reconciles });
    await down(SC, 1);
    expect(walk).toHaveLength(6);
    emit("league_curriculum_drilldown(version, Esi, term 1, node): the same learner opened level by level, subject, strand, sub-strand, topic, indicator (each line equals the lines below it plus the answers placed on it itself; the topic has one answer of its own, so its five are three, one and one)", md(walk, ["node", "type", "answers", "eligible", "in_sample", "eligible_accuracy_pct", "reconciles"]));
    const ind2 = await dd(IND2);
    expect(ind2.rows).toHaveLength(2); expect(ind2.total.answers).toBe(1);
    emit("league_curriculum_drilldown(version, Esi, term 1, Explains the process): the answers behind one indicator: her own wrong answer, and the correct answer to a question the content team also mapped here, shown as shared (it adds nothing to this indicator's total)",
      md(ind2.rows.map((r: any) => ({ outcome: r.outcome, counted: r.counted, place: r.place, shared: r.shared })), ["outcome", "counted", "place", "shared"]));
    const shape = await call(ADMIN, "select public.league_curriculum_shape($1,$2)", [v.version_id, P1]);
    expect(shape.nodes).toBe(6);
    emit("league_curriculum_shape(version, term 1): what the curriculum below the required subjects looks like (counts only: no learner)", md(shape.by_type.map((t: any) => ({ node_type: t.node_type, nodes: t.nodes, with_bank_questions: t.with_bank_questions, with_evidence: t.with_evidence })), ["node_type", "nodes", "with_bank_questions", "with_evidence"]));
    expect(JSON.stringify(shape)).not.toContain(ESI);
    // Evidence sufficiency (slice O): Kofi answers on two days, Esi on one.
    let nk = 0;
    const giveTo = async (who: string, node: string, pattern: string, days: number[]) => {
      for (let i = 0; i < pattern.length; i++) {
        nk += 1; const qid = id(34000 + nk);
        await q("insert into public.questions(id) values ($1)", [qid]);
        await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,'INDEPENDENT','CONTROLLED')",
          [who, `suff-${nk}`, new Date(Date.UTC(2026, 1, days[i], 10, nk)).toISOString(), pattern[i] === "C" ? "CORRECT" : "INCORRECT", pattern[i] === "C" ? 1 : 0, qid, node]);
      }
    };
    await giveTo(KOFI, IND1, "CCC", [12, 12, 13]); await giveTo(KOFI, IND2, "CW", [12, 13]);
    const th = await call(ADMIN, "select public.league_curriculum_thresholds_get($1)", [GH]);
    expect(th.source).toBe("DEFAULTS");
    emit("league_curriculum_thresholds_get(Ghana): the thresholds in force when nothing has been set (the proposed defaults, OD-29)",
      md(["schema_version", "min_distinct_questions", "min_distinct_days", "verified_accuracy_pct", "deficiency_accuracy_pct", "independent_share_pct"].map((k2) => ({ parameter: k2, value: th.parameters[k2] })), ["parameter", "value"]));
    const sf = (who: string, node: string | null) => call(ADMIN, "select public.league_curriculum_sufficiency($1,$2,$3,$4)", [v.version_id, who, P1, node]);
    const row = (t: string, c: any) => ({ node: t, state: c.evidence.state, questions: c.evidence.distinct_questions, days: c.evidence.distinct_days, accuracy_pct: c.evidence.accuracy_pct ?? "no evidence", indicators: c.coverage.indicators, verified: c.coverage.verified, developing: c.coverage.developing, without_enough: c.coverage.insufficient_evidence });
    const kofiTop = await sf(KOFI, null); const kofiTopic = await sf(KOFI, TOP);
    expect(kofiTopic.node.evidence.state).toBe("VERIFIED"); expect(kofiTopic.node.coverage).toEqual({ indicators: 2, verified: 1, developing: 0, insufficient_evidence: 1 });
    emit("league_curriculum_sufficiency(version, Kofi, term 1, Photosynthesis): the topic and its two indicators. Kofi answered the first indicator right three times over two days and the second right once and wrong once",
      md([row("Photosynthesis (the topic)", kofiTopic.node), ...kofiTopic.children.map((c: any) => row(`> ${c.title}`, c))], ["node", "state", "questions", "days", "accuracy_pct", "indicators", "verified", "developing", "without_enough"]));
    emit("league_curriculum_sufficiency(version, Kofi, term 1): the subject, with the coverage of the indicators below it",
      md(kofiTop.children.map((c: any) => row(c.title, c)), ["node", "state", "questions", "days", "accuracy_pct", "indicators", "verified", "developing", "without_enough"]));
    const esiTopic = await sf(ESI, TOP);
    expect(esiTopic.node.evidence.state).toBe("INSUFFICIENT_EVIDENCE");
    emit("league_curriculum_sufficiency(version, Esi, term 1, Photosynthesis): Esi answered everything on one day, so nothing is verified yet, however many she got right",
      md([row("Photosynthesis (the topic)", esiTopic.node), ...esiTopic.children.map((c: any) => row(`> ${c.title}`, c))], ["node", "state", "questions", "days", "accuracy_pct", "indicators", "verified", "developing", "without_enough"]));
    // Deficiencies and recommendations (slice P): Esi now answers the second indicator wrong on two more days.
    await giveTo(ESI, IND2, "WW", [13, 14]);
    const dfi = (who: string, type = "topic") => call(ADMIN, "select public.league_curriculum_deficiencies($1,$2,$3,$4)", [v.version_id, who, P1, type]);
    const dfRow = (c: any, kind: string) => ({ node: c.title, kind, state: c.evidence.state, questions: c.evidence.distinct_questions, days: c.evidence.distinct_days, accuracy_pct: c.evidence.accuracy_pct ?? "no evidence", action: c.recommendation?.action ?? "none", bank_questions: c.bank_questions });
    const esiDf = await dfi(ESI); const kofiDf = await dfi(KOFI);
    expect(kofiDf.summary.deficiencies).toBe(0); expect(esiDf.summary.deficiencies).toBe(1);
    emit("league_curriculum_deficiencies(version, Esi, term 1): the topics below the line. Esi has now answered the topic on three days and is mostly wrong, so it is a deficiency, and the bank can serve it; nothing is assigned or sent",
      md([...esiDf.deficiencies.map((c: any) => dfRow(c, "DEFICIENCY")), ...esiDf.gaps.map((c: any) => dfRow(c, "GAP"))], ["node", "kind", "state", "questions", "days", "accuracy_pct", "action", "bank_questions"]));
    emit("league_curriculum_deficiencies(version, Kofi, term 1): Kofi has no deficiency and no gap, so nothing is listed (a topic with too little evidence would be a gap in evidence, never a deficiency)",
      md([...kofiDf.deficiencies.map((c: any) => dfRow(c, "DEFICIENCY")), ...kofiDf.gaps.map((c: any) => dfRow(c, "GAP"))].concat(kofiDf.deficiencies.length + kofiDf.gaps.length ? [] : [{ node: "(none)", kind: "-", state: "-", questions: 0, days: 0, accuracy_pct: "-", action: "none", bank_questions: 0 }]), ["node", "kind", "state", "questions", "days", "accuracy_pct", "action", "bank_questions"]));
    const dcn = await call(ADMIN, "select public.league_curriculum_deficiency_counts($1,$2)", [v.version_id, P1]);
    expect(JSON.stringify(dcn)).not.toContain(ESI);
    emit("league_curriculum_deficiency_counts(version, term 1): counts only, no learner named: how many learners were looked at, how many show a deficiency, how many have a gap in evidence, and whether the bank can serve it",
      md([{ learners_total: dcn.learners_total, looked_at: dcn.learners_looked_at, with_a_deficiency: dcn.learners_with_a_deficiency, deficiencies: dcn.deficiencies, without_bank: dcn.deficiencies_without_bank, gaps_in_evidence: dcn.gaps_in_evidence, nodes_with_a_deficiency: dcn.nodes_with_a_deficiency }],
        ["learners_total", "looked_at", "with_a_deficiency", "deficiencies", "without_bank", "gaps_in_evidence", "nodes_with_a_deficiency"]));

    // Remediation (slice Q): reuse the topic finding and the published assignment target.
    const refresh = () => call(ADMIN, "select public.league_curriculum_remediation_refresh($1,$2,$3,$4)", [v.version_id, P1, ESI, TOP]);
    const transitions = [{ trigger: "Sufficient evidence below the deficiency line", status: (await refresh()).status }];
    const assignment = id(35101);
    const membership = id(35102);
    await q("insert into public.class_memberships(id,student_user_id) values ($1,$2)", [membership, ESI]);
    await q("insert into public.assignments(id,status,published_at,remediation_node_id) values ($1,'published','2026-02-15T10:00:00Z',$2)", [assignment, TOP]);
    await q("insert into public.assignment_targets values ($1,$2,'active')", [assignment, membership]);
    transitions.push({ trigger: "Existing assignment targets the learner and node", status: (await refresh()).status });
    await giveTo(ESI, TOP, "CCW", [16, 16, 17]);
    transitions.push({ trigger: "New sufficient evidence improves accuracy", status: (await refresh()).status });
    await giveTo(ESI, TOP, "CCC", [18, 18, 19]);
    transitions.push({ trigger: "New evidence reaches verified", status: (await refresh()).status });
    await giveTo(ESI, TOP, "WWW", [20, 20, 21]);
    transitions.push({ trigger: "New evidence after resolution supports a renewed finding", status: (await refresh()).status });
    expect(transitions.map((row) => row.status)).toEqual(["OPEN", "ASSIGNED", "IMPROVING", "RESOLVED", "REOPENED"]);
    emit("Remediation status changes for the sample topic", md(transitions, ["trigger", "status"]));
    const current = await call(ADMIN, "select public.league_curriculum_remediation_counts($1,$2)", [v.version_id, P1]);
    expect(JSON.stringify(current)).not.toContain(ESI);
    emit("Remediation counts report only the latest status of each case", md([current], ["total", "OPEN", "ASSIGNED", "IMPROVING", "RESOLVED", "REOPENED"]));
  });

  it("the enrolment history these rows copied from: one current row per learner, dates half-open", async () => {
    const en = await q<any>("select learner_user_id, institution_id, level_code, valid_from::text as valid_from, valid_to::text as valid_to, verification, source, end_reason from quizbox_league.learner_enrolments order by learner_user_id");
    expect(en.length).toBeGreaterThanOrEqual(2);
    emit("learner_enrolments", md(en.filter((e) => [AMA, KOFI].includes(e.learner_user_id)), ["learner_user_id", "institution_id", "level_code", "valid_from", "valid_to", "verification", "source", "end_reason"]));
    const per = await q<any>("select market_id, academic_year, term, starts_on::text as starts_on, ends_on::text as ends_on from quizbox_league.academic_periods where term = 1");
    emit("academic_periods", md(per, ["market_id", "academic_year", "term", "starts_on", "ends_on"]));
  });

  it("the guide prints exactly these records: every data row of the tables above is in docs/academic-league/ALGORITHM_GUIDE.md (regenerate with GUIDE_DUMP=<file>)", async () => {
    if (process.env.GUIDE_DUMP) await (await import("node:fs")).promises.writeFile(process.env.GUIDE_DUMP, out.join("\n"), "utf8");
    const guide = read("docs/academic-league/ALGORITHM_GUIDE.md").replace(/\*\*/g, "");
    const rows = out.flatMap((t) => t.split("\n").filter((l) => l.startsWith("| ")).slice(1));                                 // the data rows: after the header (the separator does not start with "| ")
    expect(rows.length).toBe(145);
    for (const r of rows) if (!/\d{2}:\d{2}:\d{2}\.\d{3}Z/.test(r)) expect(guide, r).toContain(r);                              // the one row dated by the run itself (the submit time) is not compared
  });
});
