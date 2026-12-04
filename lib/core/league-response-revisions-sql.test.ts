import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice F): independence of an answer, recorded at the source. The Phase 01 migrations, the ledger (slice A), the adapters (slice B), the live writers (slices C and D) and this migration
// are applied unchanged on isolated PostgreSQL.
// public.assessments, assessment_questions, assignments, attempts, responses and the challenge tables are STAND-INS with only the columns the migrations read. qb_submit_attempt is a stand-in that follows the REAL
// function's order. t_save is a stand-in for the REAL qb_save_response (an upsert on (attempt, question) that puts the new answer in place and RESETS is_correct to null) and t_check for the grading step of
// qb_save_practice_response (it sets is_correct on the saved answer). The REAL functions, the budget wrapper and the real tables are NOT exercised here: before turning the flag on, change an answer after
// "Check answer" in a practice attempt on Preview and read league_revision_report().
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const LIVE_CHALLENGE = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const LIVE_ATTEMPTS = "supabase/migrations/20261204170000_league_ledger_live_attempts.sql";
const MIGRATION = "supabase/migrations/20261204190000_league_response_revisions.sql";
const ROLLBACK = "supabase/rollback/league_response_revisions.sql";
const CHAIN = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS];

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n), NODE = (n: number) => id(9200 + n);
const AS = (n: number) => id(7500 + n), AT = (n: number) => id(7700 + n);
const FLAG = "flags.league_response_revisions";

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
  create table public.responses(id uuid primary key default gen_random_uuid(), attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, selected_value jsonb, is_correct boolean, marks_awarded numeric default 0,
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
      continue when nullif(btrim(coalesce(r.selected_answer, '')), '') is null and r.selected_value is null;
      ok := coalesce(r.selected_answer = 'A', false) or coalesce(r.selected_value ->> 'v' = 'right', false);
      update public.responses set is_correct = ok, marks_awarded = case when ok then r.m else 0 end where id = r.id;
      if ok then v_score := v_score + r.m; end if;
    end loop;
    update public.attempts set submitted_at = now(), score = v_score where id = a.id;
    update public.attempts set status = 'submitted' where id = a.id;
    return jsonb_build_object('ok', true, 'score', v_score);
  end $f$;
  create function public.qb_complete_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$
  begin
    return public.qb_submit_attempt(p_attempt);
  exception when others then
    return jsonb_build_object('ok', false, 'status', 400, 'error', sqlerrm);
  end $f$;
  grant execute on function public.qb_complete_attempt(uuid) to authenticated;
  -- the REAL qb_save_response upserts on (attempt_id, question_id), puts the new answer in place and resets is_correct to null
  create function public.t_save(p_attempt uuid, p_q uuid, p_answer text) returns void language sql security definer set search_path = '' as $f$
    insert into public.responses(attempt_id, question_id, selected_answer, answered_at) values (p_attempt, p_q, p_answer, now())
    on conflict (attempt_id, question_id) do update set selected_answer = excluded.selected_answer, selected_value = null, answered_at = now(), is_correct = null, marks_awarded = 0 $f$;
  -- the grading step of qb_save_practice_response: the answer was saved, now it is graded and the learner is shown the correct answer
  create function public.t_check(p_attempt uuid, p_q uuid) returns void language sql security definer set search_path = '' as $f$
    update public.responses set is_correct = coalesce(selected_answer = 'A', false), marks_awarded = case when selected_answer = 'A' then 1 else 0 end where attempt_id = p_attempt and question_id = p_q $f$;
  grant execute on function public.t_save(uuid,uuid,text), public.t_check(uuid,uuid) to authenticated;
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
// PGlite's clock is coarse: two steps in one millisecond would tie, so the steps whose order matters are separated.
const tick = () => q("select pg_sleep(0.03)");
const flag = async (key: string, on: boolean) => { await tick(); await q("update public.platform_settings set value=$2::jsonb where key=$1", [key, on ? "true" : "false"]); };
const ledger = async (where = "true") => q<any>(`select * from quizbox_league.evidence_ledger where ${where} order by source, source_ref`);
const failures = async (source = "REVISION") => q<any>("select * from quizbox_league.ledger_live_failures where source=$1 order by id", [source]);
const windows = async () => q<any>("select * from quizbox_league.revision_capture_windows order by id");
const revisions = async () => q<any>("select * from quizbox_league.response_revisions order by response_id");
const save = (attempt: number, qn: number, answer: string) => q("select public.t_save($1,$2,$3)", [AT(attempt), Q(qn), answer]);
const check = (attempt: number, qn: number) => q("select public.t_check($1,$2)", [AT(attempt), Q(qn)]);
const rid = async (attempt: number, qn: number) => (await q<any>("select id from public.responses where attempt_id=$1 and question_id=$2", [AT(attempt), Q(qn)]))[0].id as string;
const revision = async (attempt: number, qn: number) => (await q<any>("select * from quizbox_league.response_revisions where response_id=$1", [await rid(attempt, qn)]))[0];
const open = (attempt: number, learner: string, assessment: number) => q("insert into public.attempts(id, assessment_id, student_user_id) values ($1,$2,$3)", [AT(attempt), AS(assessment), learner]);
const submit = async (learner: string, attempt: number) => { await tick(); await as(learner); const r = await rpc<any>("select public.qb_complete_attempt($1)", [AT(attempt)]); await db.exec("reset role"); return r; };
const label = async (attempt: number, qn: number) => (await q<any>("select independence from quizbox_league.ledger_attempt_rows($1) where source_ref=$2", [AT(attempt), await rid(attempt, qn)]))[0]?.independence;
// A practice answer as a learner gives it: save, then "Check answer" (grading and feedback).
const answer = async (attempt: number, qn: number, ans: string) => { await save(attempt, qn, ans); await check(attempt, qn); };

const seed = async () => {
  for (let n = 1; n <= 4; n++) await q("insert into public.questions values ($1,$2)", [Q(n), NODE(n)]);
  await q("insert into public.assessments values ($1,'SELF_PRACTICE',null),($2,'MOCK_EXAM',null)", [AS(3), AS(4)]);
  for (const a of [3, 4]) for (let qn = 1; qn <= 4; qn++) await q("insert into public.assessment_questions(assessment_id, question_id) values ($1,$2)", [AS(a), Q(qn)]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  for (const f of [...CHAIN, MIGRATION]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await seed();
}, 60_000);
afterAll(async () => { await db.close(); });

describe("the flag is off (the starting state)", () => {
  it("starts off with no capture window, and changing a graded answer records nothing", async () => {
    expect((await q("select value from public.platform_settings where key=$1", [FLAG]))[0].value).toBe(false);
    expect(await windows()).toHaveLength(0);
    await open(1, U(1), 3);
    await answer(1, 1, "B");                     // wrong, shown the correct answer
    await answer(1, 1, "A");                     // changes it after the feedback
    expect(await revisions()).toHaveLength(0);
    expect(await failures()).toHaveLength(0);
    expect((await q<any>("select selected_answer, is_correct from public.responses where attempt_id=$1", [AT(1)]))[0]).toEqual({ selected_answer: "A", is_correct: true });   // the answer saved as before
  });
  it("labels nothing INDEPENDENT while no capture has ever been on: an answer is UNKNOWN", async () => {
    await submit(U(1), 1);
    expect(await label(1, 1)).toBe("UNKNOWN");
  });
});

describe("the capture windows", () => {
  it("opens one when the flag turns on, keeps one when it is set on again, and closes it when it turns off", async () => {
    await flag(FLAG, true);
    expect(await windows()).toHaveLength(1);
    expect((await windows())[0].ended_at).toBeNull();
    await flag(FLAG, true);
    expect(await windows()).toHaveLength(1);
    await flag(FLAG, false);
    const w = await windows();
    expect(w).toHaveLength(1);
    expect(w[0].ended_at).not.toBeNull();
    await flag(FLAG, true);
    expect(await windows()).toHaveLength(2);
    expect((await windows())[1].ended_at).toBeNull();
  });
  it("closes the window when the flag row is deleted (the flag then reads as off) and opens a new one when it is put back", async () => {
    await q("delete from public.platform_settings where key=$1", [FLAG]);
    expect((await windows()).filter((w) => w.ended_at === null)).toHaveLength(0);
    await q("insert into public.platform_settings(key, value, description) values ($1,'true','x')", [FLAG]);
    expect((await windows()).filter((w) => w.ended_at === null)).toHaveLength(1);
    expect(await windows()).toHaveLength(3);
  });
  it("ignores every other setting", async () => {
    await q("insert into public.platform_settings(key, value, description) values ('flags.other','true','x')");
    await q("update public.platform_settings set value='false' where key='flags.other'");
    expect((await windows()).filter((w) => w.ended_at === null)).toHaveLength(1);
    expect(await windows()).toHaveLength(3);
  });
  it("has at most one open window, enforced by the table", async () => {
    await expect(q("insert into quizbox_league.revision_capture_windows(started_at) values (now())")).rejects.toThrow(/unique|duplicate/i);
  });
});

describe("the capture of a changed answer", () => {
  it("records nothing for a first answer, for an answer that was never graded, and for the same answer given again", async () => {
    await open(2, U(2), 3);
    await save(2, 1, "B");                       // first save: an insert
    await save(2, 1, "C");                       // changed, but never graded (no feedback was shown): not help
    await check(2, 1);
    await check(2, 1);                           // graded twice, same answer
    await save(2, 1, "C");                       // same answer again after grading: the learner saw the result and answered the same
    expect(await revisions()).toHaveLength(0);
  });
  it("records a change after grading: how often, and whether the first graded answer was right", async () => {
    await check(2, 1);                           // the answer C is graded (wrong)
    await save(2, 1, "A");                       // changed after feedback: revision 1, the first graded answer was wrong
    await check(2, 1);
    expect(await revision(2, 1)).toMatchObject({ attempt_id: AT(2), question_id: Q(1), first_is_correct: false, revisions: 1 });
    await save(2, 1, "B");                       // revision 2: first_is_correct keeps the FIRST graded outcome
    await check(2, 1);
    expect(await revision(2, 1)).toMatchObject({ first_is_correct: false, revisions: 2 });
    await answer(2, 2, "A");                     // a second question: right first time
    await save(2, 2, "C");                       // changed after being right
    expect(await revision(2, 2)).toMatchObject({ first_is_correct: true, revisions: 1 });
    expect((await q<any>("select selected_answer, is_correct from public.responses where attempt_id=$1 and question_id=$2", [AT(2), Q(1)]))[0]).toEqual({ selected_answer: "B", is_correct: false });   // the save itself behaved as before
  });
  it("records a change of an answer held in selected_value as well", async () => {
    await open(3, U(2), 3);
    await q("insert into public.responses(attempt_id, question_id, selected_value, is_correct) values ($1,$2,'{\"v\":\"wrong\"}'::jsonb, false)", [AT(3), Q(1)]);
    await q("update public.responses set selected_value='{\"v\":\"right\"}'::jsonb where attempt_id=$1", [AT(3)]);
    expect(await revision(3, 1)).toMatchObject({ first_is_correct: false, revisions: 1 });
  });
});

describe("the label on the evidence", () => {
  it("says ASSISTED for a changed answer, INDEPENDENT for an untouched one answered while the capture was on, and UNKNOWN for an answer older than the capture", async () => {
    await open(4, U(3), 3);
    await answer(4, 1, "A");                     // untouched
    await answer(4, 2, "B");
    await answer(4, 2, "A");                     // changed after feedback
    await submit(U(3), 4);
    expect(await label(4, 1)).toBe("INDEPENDENT");
    expect(await label(4, 2)).toBe("ASSISTED");
    // attempt 5: answered BEFORE the capture was on
    await flag(FLAG, false);
    await open(5, U(3), 4);
    await answer(5, 1, "A");
    await tick();
    await flag(FLAG, true);
    await submit(U(3), 5);
    expect(await label(5, 1)).toBe("UNKNOWN");
  });
  it("says UNKNOWN when the capture was switched off before the attempt was submitted", async () => {
    await open(6, U(3), 3);
    await answer(6, 1, "A");
    await flag(FLAG, false);
    await answer(6, 1, "B");                     // a change while the capture is off is NOT seen...
    await flag(FLAG, true);
    await tick();
    await submit(U(3), 6);
    expect(await revisions().then((r) => r.filter((x) => x.attempt_id === AT(6)))).toHaveLength(0);
    expect(await label(6, 1)).toBe("UNKNOWN");   // ...and that is exactly why the label is not INDEPENDENT
  });
  it("says ASSISTED even if the capture was switched off later: a recorded fact does not depend on the window", async () => {
    await open(7, U(3), 3);
    await answer(7, 1, "B"); await answer(7, 1, "A");
    await flag(FLAG, false);
    await submit(U(3), 7);
    expect(await label(7, 1)).toBe("ASSISTED");
    await flag(FLAG, true);
  });
  it("says UNKNOWN for an answer whose recording failed, never INDEPENDENT", async () => {
    await open(8, U(3), 3);
    await q("alter table quizbox_league.response_revisions add constraint boom check (revisions < 0) not valid");
    await answer(8, 1, "B");
    await answer(8, 1, "A");                     // the capture fails here; the learner's save must not
    await q("alter table quizbox_league.response_revisions drop constraint boom");
    expect((await q<any>("select selected_answer, is_correct from public.responses where attempt_id=$1", [AT(8)]))[0]).toEqual({ selected_answer: "A", is_correct: true });
    const f = await failures();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ source: "REVISION", source_ref: await rid(8, 1) });
    expect(await q("select 1 from quizbox_league.response_revisions where response_id=$1", [await rid(8, 1)])).toHaveLength(0);
    await submit(U(3), 8);
    expect(await label(8, 1)).toBe("UNKNOWN");
  });
  it("keeps answers outside an attempt that belongs to the ledger readers: challenge answers stay UNKNOWN", async () => {
    await q("insert into public.challenge_questions values ($1,$2)", [id(9500), Q(1)]);
    await q("insert into public.challenge_attempts values ($1,$2,now(),1,false)", [id(9501), U(3)]);
    await q("insert into public.challenge_responses values ($1,$2,0,true)", [id(9501), id(9500)]);
    const rows = await q<any>("select independence from quizbox_league.ledger_source_rows() where source='CHALLENGE'");
    expect(rows).toHaveLength(1);
    expect(rows[0].independence).toBe("UNKNOWN");
  });
});

describe("the live writer carries the label into the ledger", () => {
  it("writes INDEPENDENT and ASSISTED when an attempt is submitted, and an idempotent repeat changes nothing", async () => {
    await flag("flags.league_hierarchy", true); await flag("flags.league_evidence_ledger", true); await flag("flags.league_ledger_live_attempts", true);
    await open(10, U(4), 3);
    await answer(10, 1, "A");
    await answer(10, 2, "B"); await answer(10, 2, "A");
    await answer(10, 3, "B");
    expect(await submit(U(4), 10)).toMatchObject({ ok: true });
    const rows = await ledger(`learner_user_id='${U(4)}'`);
    expect(rows).toHaveLength(3);
    const ids: Record<number, string> = {};
    for (const n of [1, 2, 3]) ids[n] = await rid(10, n);
    const of = (n: number) => rows.find((r: any) => r.source_ref === ids[n]);
    expect(of(1).independence).toBe("INDEPENDENT");
    expect(of(2).independence).toBe("ASSISTED");
    expect(of(3).independence).toBe("INDEPENDENT");                    // wrong, never changed: independent, and still INCORRECT
    expect(of(3).outcome).toBe("INCORRECT");
    await q("select quizbox_league.ledger_append(l.learner_user_id, l.source, l.source_ref, l.occurred_at, l.outcome, l.marks_awarded, l.marks_available, l.question_id, l.question_version_id, null, l.response_seconds, l.independence, l.evidence_quality) from quizbox_league.evidence_ledger l where l.learner_user_id=$1 limit 1", [U(4)]);
    expect(await ledger(`learner_user_id='${U(4)}'`)).toHaveLength(3);
    expect(await failures("ATTEMPT")).toHaveLength(0);
  });
});

describe("the report", () => {
  it("is for administrators only and needs the ledger on", async () => {
    await as(STAFF); await err("select public.league_revision_report()", [], /LG_NOT_AUTHORISED/); await db.exec("reset role");
    await as(GUARDIAN); await err("select public.league_revision_report()", [], /LG_NOT_AUTHORISED/); await db.exec("reset role");
    await as(null); await err("select public.league_revision_report()", [], /permission denied/); await db.exec("reset role");
    await flag("flags.league_evidence_ledger", false);
    await as(ADMIN); await err("select public.league_revision_report()", [], /QB_FEATURE_DISABLED/); await db.exec("reset role");
    await flag("flags.league_evidence_ledger", true);
  });
  it("counts the capture, the changed answers and the labels, without naming anyone", async () => {
    await as(ADMIN);
    const r = await rpc<any>("select public.league_revision_report()");
    await db.exec("reset role");
    expect(r.capture).toMatchObject({ on_now: true, failures: 1 });
    expect(r.capture.windows).toBeGreaterThanOrEqual(3);
    const all = await revisions();
    expect(r.revised.responses_revised).toBe(all.length);
    expect(r.revised.revisions).toBe(all.reduce((s: number, x: any) => s + x.revisions, 0));
    expect(r.revised.first_right_then_changed).toBe(all.filter((x: any) => x.first_is_correct === true).length);
    expect(r.revised.first_wrong_then_changed).toBe(all.filter((x: any) => x.first_is_correct === false).length);
    expect(r.revised.max_revisions_one_answer).toBe(2);
    expect(r.ledger_labels.all).toEqual({ INDEPENDENT: 2, ASSISTED: 1 });
    expect(r.ledger_labels.by_source.PRACTICE).toEqual({ INDEPENDENT: 2, ASSISTED: 1 });
    expect(JSON.stringify(r)).not.toContain(U(4));
  });
  it("shows the capture failures in the live status of slice C", async () => {
    await as(ADMIN);
    const s = await rpc<any>("select public.league_ledger_live_status()");
    await db.exec("reset role");
    expect(s.failures_by_source).toMatchObject({ REVISION: 1 });
  });
});

describe("access", () => {
  it("keeps both tables, the capture functions and the reader away from browsers", async () => {
    for (const who of [U(1), STAFF, ADMIN, null]) {
      await as(who);
      await err("select * from quizbox_league.response_revisions", [], /permission denied/);
      await err("select * from quizbox_league.revision_capture_windows", [], /permission denied/);
      await err("select * from quizbox_league.ledger_attempt_rows(null)", [], /permission denied/);
      await err("select quizbox_league.response_revision_live()", [], /permission denied/);
    }
    await db.exec("reset role");
  });
  it("leaves the learner's own save working for a browser role", async () => {
    await open(11, U(1), 3);
    await as(U(1));
    await db.query("select public.t_save($1,$2,'B')", [AT(11), Q(1)]);
    await db.query("select public.t_check($1,$2)", [AT(11), Q(1)]);
    await db.query("select public.t_save($1,$2,'A')", [AT(11), Q(1)]);
    await db.exec("reset role");
    expect(await revision(11, 1)).toMatchObject({ revisions: 1, first_is_correct: false });
  });
});

describe("applying the migration twice, and the rollback", () => {
  it("can be applied again without error, keeping the flag, the windows and the revisions", async () => {
    const w = (await windows()).length, r = (await revisions()).length;
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int as n from public.platform_settings where key=$1", [FLAG]))[0].n).toBe(1);
    expect(await windows()).toHaveLength(w);
    expect(await revisions()).toHaveLength(r);
  });
  it("is rolled back completely: no triggers, tables, report or flag; the slice D reader is back; the ledger keeps its labels", async () => {
    const before = await ledger();
    await db.exec(read(ROLLBACK));
    expect(await q("select 1 from pg_trigger where tgname in ('response_revision','revision_capture_set','revision_capture_del')")).toHaveLength(0);
    expect(await q("select to_regclass('quizbox_league.response_revisions') as a, to_regclass('quizbox_league.revision_capture_windows') as b").then((x) => x[0])).toEqual({ a: null, b: null });
    expect(await q("select 1 from pg_proc where proname in ('league_revision_report','response_revision_live','revision_capture_track')")).toHaveLength(0);
    expect(await q("select 1 from public.platform_settings where key=$1", [FLAG])).toHaveLength(0);
    expect(await ledger()).toEqual(before);
    await open(12, U(2), 3);
    await answer(12, 1, "B"); await answer(12, 1, "A");                 // the save behaves as before, with nothing recorded
    await submit(U(2), 12);
    expect((await q<any>("select independence from quizbox_league.ledger_attempt_rows($1)", [AT(12)])).map((x) => x.independence)).toEqual(["UNKNOWN"]);
    await db.exec(read(MIGRATION));                                       // and it can be applied again
    expect(await q("select 1 from pg_trigger where tgname='response_revision'")).toHaveLength(1);
  });
});

describe("installing on a database that is not ready", () => {
  const fresh = async (chain: string[], shape = sources) => {
    const d = new PGlite();
    await d.exec(base); await d.exec(shape);
    for (const f of chain) await d.exec(read(f));
    return d;
  };
  const n = async (d: PGlite, sql: string) => (await d.query<{ n: number }>(sql)).rows[0].n;
  it("refuses when a table lacks a column it needs, and says which, and installs nothing", async () => {
    const d = await fresh(CHAIN, sources.replace(", submitted_at timestamptz", ""));
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*attempts\.submitted_at/);
      await d.exec("rollback");
      expect(await n(d, "select count(*)::int n from pg_trigger where tgrelid='public.responses'::regclass and not tgisinternal")).toBe(0);
      expect(await n(d, "select count(*)::int n from public.platform_settings where key='flags.league_response_revisions'")).toBe(0);
    } finally { await d.close(); }
  }, 60_000);
  it("refuses when slice D has not been applied", async () => {
    const d = await fresh(CHAIN.slice(0, -1));
    try {
      await expect(d.exec(read(MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE.*20261204170000/);
      await d.exec("rollback");
    } finally { await d.close(); }
  }, 60_000);
});
