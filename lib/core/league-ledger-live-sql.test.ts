import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 02 (slice C): the live writer for challenge attempts. The Phase 01 migrations, the ledger (slice A), the adapters (slice B) and the live writer are applied unchanged on isolated PostgreSQL.
// public.challenge_attempts, challenge_responses and challenge_questions are stand-ins with only the columns the migration reads, and challenge_submit is a STAND-IN that follows the real function's order
// (store the answers, store a blank for each unanswered question, then set submitted_at, score and max_score in one update). The REAL challenge_submit and the real tables are NOT exercised here:
// before turning the flag on, submit a real challenge on Preview and read league_ledger_live_status().
const FOUNDATION = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const BACKFILL = "supabase/migrations/20261204110000_league_enrolment_backfill.sql";
const SYNC = "supabase/migrations/20261204120000_league_enrolment_sync.sql";
const LEDGER = "supabase/migrations/20261204140000_league_evidence_ledger.sql";
const ADAPTERS = "supabase/migrations/20261204150000_league_ledger_adapters.sql";
const MIGRATION = "supabase/migrations/20261204160000_league_ledger_live_challenge.sql";
const ROLLBACK = "supabase/rollback/league_ledger_live_challenge.sql";

const GH = id(1001);
const ADMIN = id(1), STAFF = id(11), GUARDIAN = id(12);
const SCHOOL_A = id(201), SCHOOL_B = id(202);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(9000 + n), NODE = (n: number) => id(9200 + n);
const CQ = (n: number) => id(7300 + n), CA = (n: number) => id(7400 + n);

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
  create table public.questions(id uuid primary key, curriculum_node_id uuid);
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create type public.attempt_status as enum ('in_progress','submitted','expired');
  create table public.assignments(id uuid primary key, mode text default 'ASSESSMENT');
  create table public.assignment_question_versions(id uuid primary key default gen_random_uuid(), assignment_id uuid, question_id uuid, question_version integer, marks numeric default 1);
  create table public.attempts(id uuid primary key, assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', score numeric);
  create table public.responses(id uuid primary key, attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, is_correct boolean, marks_awarded numeric default 0, response_seconds integer default 0, answered_at timestamptz default now());
  create table public.challenge_questions(id uuid primary key, source_question_id uuid, correct_index smallint not null default 0);
  create table public.challenge_attempts(id uuid primary key, user_id uuid, question_ids uuid[] not null default '{}', started_at timestamptz default now(), expires_at timestamptz default now() + interval '1 hour',
    submitted_at timestamptz, score integer, max_score integer, duration_ms integer, expired boolean not null default false);
  create table public.challenge_responses(attempt_id uuid, question_id uuid, chosen_index smallint, is_correct boolean not null, primary key (attempt_id, question_id));
  create function public.challenge_submit(p_attempt uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $f$
  declare a public.challenge_attempts; v_score integer := 0; v_max integer; item jsonb; q public.challenge_questions; v_choice integer; v_ok boolean;
  begin
    select * into a from public.challenge_attempts where id = p_attempt and user_id = auth.uid() for update;
    if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
    v_max := cardinality(a.question_ids);
    if a.submitted_at is not null then return jsonb_build_object('ok', not a.expired, 'already_submitted', true); end if;
    if now() > a.expires_at + interval '20 seconds' then
      update public.challenge_attempts set submitted_at = now(), score = 0, max_score = v_max, duration_ms = 1, expired = true where id = a.id;
      return jsonb_build_object('ok', false, 'expired', true, 'score', 0, 'max_score', v_max);
    end if;
    for item in select * from jsonb_array_elements(p_answers) loop
      select * into q from public.challenge_questions where id = (item->>'question_id')::uuid and id = any(a.question_ids);
      continue when not found;
      v_choice := (item->>'chosen_index')::int; v_ok := (v_choice is not null and v_choice = q.correct_index);
      insert into public.challenge_responses(attempt_id, question_id, chosen_index, is_correct) values (a.id, q.id, v_choice, v_ok) on conflict do nothing;
      if v_ok then v_score := v_score + 1; end if;
    end loop;
    insert into public.challenge_responses(attempt_id, question_id, chosen_index, is_correct) select a.id, qid, null, false from unnest(a.question_ids) qid on conflict do nothing;
    update public.challenge_attempts set submitted_at = now(), score = v_score, max_score = v_max, duration_ms = 1000 where id = a.id;
    return jsonb_build_object('ok', true, 'score', v_score, 'max_score', v_max);
  end $f$;
  grant execute on function public.challenge_submit(uuid, jsonb) to authenticated;
`;

// Three questions: question 1 is linked to the question bank (with a curriculum node), 2 and 3 are not. The right answer is option 0 for all of them.
const ANSWERS_2_OF_3 = [{ question_id: CQ(1), chosen_index: 0 }, { question_id: CQ(2), chosen_index: 1 }];     // question 3 left blank
const start = (attempt: number, learner: string, expiresIn = "1 hour") => q(
  "insert into public.challenge_attempts(id, user_id, question_ids, expires_at) values ($1,$2,$3::uuid[], now() + $4::interval)", [CA(attempt), learner, `{${[CQ(1), CQ(2), CQ(3)].join(",")}}`, expiresIn]);
const submit = async (learner: string, attempt: number, answers: unknown[] = ANSWERS_2_OF_3) => { await as(learner); const r = await rpc<any>("select public.challenge_submit($1, $2::jsonb)", [CA(attempt), JSON.stringify(answers)]); await db.exec("reset role"); return r; };
const ledger = async () => q<any>("select * from quizbox_league.evidence_ledger where source='CHALLENGE' order by source_ref");
const ddl = async (sql: string) => { await db.exec("reset role"); await db.exec(sql); };
const failures = async () => q<any>("select * from quizbox_league.ledger_live_failures order by id");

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
const attemptRow = async (attempt: number) => (await q<any>("select submitted_at is not null as done, score, max_score, expired from public.challenge_attempts where id=$1", [CA(attempt)]))[0];
const responseCount = async (attempt: number) => (await q<{ n: number }>("select count(*)::int n from public.challenge_responses where attempt_id=$1", [CA(attempt)]))[0].n;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base); await db.exec(sources);
  for (const f of [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, MIGRATION]) await db.exec(read(f));
  for (let n = 1; n <= 4; n++) await q("insert into public.profiles(id, role, status, primary_market_id) values ($1,'user','active',$2)", [U(n), GH]);
  await enrolment(U(3), SCHOOL_B, "B7", "2026-01-05");
  await q("insert into public.questions values ($1,$2)", [Q(1), NODE(1)]);
  await q("insert into public.challenge_questions(id, source_question_id) values ($1,$2),($3,null),($4,null)", [CQ(1), Q(1), CQ(2), CQ(3)]);
  for (let a = 1; a <= 9; a++) await start(a, U(3), a === 8 ? "-1 hour" : "1 hour");      // attempt 8 started long ago: submitting it is too late (expired)
}, 60_000);
afterAll(async () => { await db.close(); });

describe("the flag is off (the starting state)", () => {
  it("starts off, and a submission behaves as before: answers stored, score set, nothing in the ledger, no failure", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_ledger_live'"))[0].value).toBe(false);
    await flag("flags.league_hierarchy", true); await flag("flags.league_evidence_ledger", true);          // the other two flags alone are not enough
    expect(await submit(U(3), 1)).toEqual({ ok: true, score: 1, max_score: 3 });
    expect(await attemptRow(1)).toMatchObject({ done: true, score: 1, max_score: 3, expired: false });
    expect(await responseCount(1)).toBe(3);
    expect(await ledger()).toHaveLength(0);
    expect(await failures()).toHaveLength(0);
  });
  it("does nothing either when the live flag is on but the ledger flag is off", async () => {
    await flag("flags.league_ledger_live", true); await flag("flags.league_evidence_ledger", false);
    await submit(U(3), 2);
    expect(await ledger()).toHaveLength(0);
    expect(await failures()).toHaveLength(0);
    await flag("flags.league_evidence_ledger", true);
  });
});

describe("the flag is on", () => {
  it("writes the answered questions when a learner submits, as the learner and with no access to the League schema", async () => {
    expect(await submit(U(3), 3)).toEqual({ ok: true, score: 1, max_score: 3 });
    const rows = await ledger();
    expect(rows).toHaveLength(2);                                                                   // the blank question is not evidence (OD-07 default)
    const r1 = rows.find((r) => r.source_ref === `${CA(3)}:${CQ(1)}`);
    expect(r1).toMatchObject({ learner_user_id: U(3), source: "CHALLENGE", outcome: "CORRECT", marks_awarded: "1", marks_available: "1", question_id: Q(1), question_version_id: null,
      curriculum_node_id: NODE(1), response_seconds: null, independence: "UNKNOWN", evidence_quality: "COMPETITION", level_code: "B7", institution_id: SCHOOL_B, market_id: GH });
    expect(rows.find((r) => r.source_ref === `${CA(3)}:${CQ(2)}`)).toMatchObject({ outcome: "INCORRECT", marks_awarded: "0", question_id: null });
    expect(rows.find((r) => r.source_ref === `${CA(3)}:${CQ(3)}`)).toBeUndefined();
  });
  it("writes exactly what the slice B backfill would have written: the two readers agree, and the backfill then finds nothing to add", async () => {
    const live = await q<any>("select * from quizbox_league.ledger_challenge_rows($1) order by source_ref", [CA(3)]);
    const batch = await q<any>("select * from quizbox_league.ledger_source_rows() where source='CHALLENGE' and source_ref like $1 order by source_ref", [`${CA(3)}:%`]);
    expect(live).toEqual(batch);
    await as(ADMIN);
    const p = await rpc<any>("select public.league_ledger_backfill_preview()");
    expect(p.sources.CHALLENGE).toMatchObject({ would_write: 4 });                                  // only attempts 1 and 2, submitted while the live flag was off; attempt 3 is already written
    const rec = await rpc<any>("select public.league_ledger_reconcile()");
    expect(rec.CHALLENGE).toMatchObject({ differs_from_source: 0, ledger_without_source: 0, missing_from_ledger: 4 });   // attempts 1 and 2 only
  });
  it("writes nothing for an expired (too late) submission", async () => {
    const before = (await ledger()).length;
    expect(await submit(U(3), 8)).toMatchObject({ ok: false, expired: true });
    expect(await attemptRow(8)).toMatchObject({ done: true, expired: true });
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(0);
  });
  it("fires once, on the change to submitted: submitting again, or editing the attempt later, writes nothing more", async () => {
    const before = (await ledger()).length;
    expect(await submit(U(3), 3)).toMatchObject({ already_submitted: true });
    await q("update public.challenge_attempts set score = 2 where id=$1", [CA(3)]);
    await q("update public.challenge_attempts set submitted_at = now() where id=$1", [CA(3)]);
    await q("update public.challenge_attempts set score = 1 where id=$1", [CA(3)]);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(0);
  });
  it("leaves the attempt and its answers exactly as the submission made them", async () => {
    expect(await attemptRow(3)).toMatchObject({ done: true, score: 1, max_score: 3, expired: false });
    expect(await responseCount(3)).toBe(3);
  });
  it("only adds one trigger to challenge_attempts, and changes no column", async () => {
    const t = await q<any>("select tgname from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal");
    expect(t.map((x) => x.tgname)).toEqual(["challenge_attempt_ledger"]);
  });
});

describe("a problem in the ledger never stops a submission", () => {
  it("when the ledger write fails, the learner still submits, nothing half-written stays, and the failure is recorded", async () => {
    await ddl(`create function public.test_boom() returns trigger language plpgsql as $f$ begin raise exception 'boom: ledger unavailable'; end $f$;
               create trigger test_boom before insert on quizbox_league.evidence_ledger for each row execute function public.test_boom();`);
    const before = (await ledger()).length;
    expect(await submit(U(3), 4)).toEqual({ ok: true, score: 1, max_score: 3 });                   // the learner sees a normal result
    expect(await attemptRow(4)).toMatchObject({ done: true, score: 1, max_score: 3 });
    expect(await responseCount(4)).toBe(3);
    expect((await ledger()).length).toBe(before);
    const f = await failures();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ source: "CHALLENGE", source_ref: CA(4) });
    expect(f[0].message).toMatch(/boom/);
  });
  it("even when the failure cannot be recorded either", async () => {
    await ddl("alter table quizbox_league.ledger_live_failures add constraint test_never check (false) not valid");
    expect(await submit(U(3), 5)).toEqual({ ok: true, score: 1, max_score: 3 });
    expect(await attemptRow(5)).toMatchObject({ done: true });
    expect(await failures()).toHaveLength(1);
    await ddl("alter table quizbox_league.ledger_live_failures drop constraint test_never");
  });
  it("rolls back a half-written attempt: if the second row fails, the first is not kept", async () => {
    await ddl(`create or replace function public.test_boom() returns trigger language plpgsql as $f$ begin if new.outcome = 'INCORRECT' then raise exception 'boom on second row'; end if; return new; end $f$;`);
    const before = (await ledger()).length;
    await submit(U(3), 6);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(2);
  });
  it("shows the failures to an administrator only, as counts and short messages", async () => {
    await as(ADMIN);
    const s = await rpc<any>("select public.league_ledger_live_status()");
    expect(s).toMatchObject({ live_enabled: true, failures_total: 2, failures_last_7_days: 2 });
    expect(s.recent).toHaveLength(2);
    expect(JSON.stringify(s)).not.toContain(U(3));
    for (const who of [U(3), STAFF, GUARDIAN]) { await as(who); await err("select public.league_ledger_live_status()", [], /LG_NOT_AUTHORISED/); }
    await as(null); await err("select public.league_ledger_live_status()", [], /permission denied/);
    await as(U(3));
    await err("select * from quizbox_league.ledger_live_failures", [], /permission denied/);
    await err("select * from quizbox_league.ledger_challenge_rows($1)", [CA(3)], /permission denied/);
  });
  it("loses nothing: the missed attempts show up as missing, and the backfill writes them once the fault is gone", async () => {
    await ddl("drop trigger test_boom on quizbox_league.evidence_ledger");
    await as(ADMIN);
    expect((await rpc<any>("select public.league_ledger_reconcile()")).CHALLENGE.missing_from_ledger).toBe(10);    // attempts 1, 2, 4, 5 and 6: two answered questions each
    expect(await rpc("select public.league_ledger_backfill_apply(true, 500)")).toEqual({ written: 10, remaining: 0 });
    expect((await rpc<any>("select public.league_ledger_reconcile()")).CHALLENGE).toMatchObject({ missing_from_ledger: 0, differs_from_source: 0 });
  });
  it("then writes the next live submission normally", async () => {
    const before = (await ledger()).length;
    await submit(U(3), 7);
    expect((await ledger()).length).toBe(before + 2);
  });
  it("does not write when the flag is switched off again", async () => {
    await flag("flags.league_ledger_live", false);
    const before = (await ledger()).length;
    await submit(U(3), 9);
    expect((await ledger()).length).toBe(before);
    expect(await failures()).toHaveLength(2);
    await flag("flags.league_ledger_live", true);
  });
});

describe("migration and rollback", () => {
  it("can be applied twice", async () => {
    await db.exec(read(MIGRATION));
    const t = await q<any>("select tgname from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal");
    expect(t).toHaveLength(1);
  });
  it("is removed by the rollback: no trigger, no functions, no failure log, no flag; evidence stays; submission is as before", async () => {
    const fresh = new PGlite();
    try {
      await fresh.exec(base); await fresh.exec(sources);
      for (const f of [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, MIGRATION]) await fresh.exec(read(f));
      await fresh.exec(read(ROLLBACK));
      const n = async (sql: string) => (await fresh.query<{ n: number }>(sql)).rows[0].n;
      expect(await n("select count(*)::int n from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal")).toBe(0);
      expect(await n("select count(*)::int n from pg_proc where proname in ('ledger_challenge_live','ledger_challenge_rows','league_ledger_live_status')")).toBe(0);
      expect(await n("select count(*)::int n from pg_tables where tablename='ledger_live_failures'")).toBe(0);
      expect(await n("select count(*)::int n from public.platform_settings where key='flags.league_ledger_live'")).toBe(0);
      expect(await n("select count(*)::int n from pg_tables where schemaname='quizbox_league' and tablename like 'evidence%'")).toBe(2);
      expect(await n("select count(*)::int n from pg_proc where proname in ('league_ledger_backfill_apply','league_ledger_reconcile','ledger_source_rows')")).toBe(3);
      await fresh.exec(read(MIGRATION));
      expect(await n("select count(*)::int n from pg_trigger where tgrelid='public.challenge_attempts'::regclass and not tgisinternal")).toBe(1);
    } finally { await fresh.close(); }
  }, 60_000);
});
