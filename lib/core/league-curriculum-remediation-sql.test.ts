import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Phase 04 slice Q runs the League chain on isolated PostgreSQL with stand-in source tables.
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
const DRILLDOWN = "supabase/migrations/20261205060000_league_curriculum_drilldown.sql";
const SUFFICIENCY = "supabase/migrations/20261205070000_league_curriculum_sufficiency.sql";
const MIGRATION = "supabase/migrations/20261205080000_league_curriculum_deficiency.sql";
const UPTO_DRILL = [FOUNDATION, BACKFILL, SYNC, LEDGER, ADAPTERS, LIVE_CHALLENGE, LIVE_ATTEMPTS, FAMILIES, REVISIONS, UNANSWERED, TTF, POLICY, ELIGIBILITY, MASTERY, DRILLDOWN];
const CHAIN = [...UPTO_DRILL, SUFFICIENCY];

const GH = id(1001), OTHER_MARKET = id(1002);
const ADMIN = id(1), ADMIN2 = id(2), SUSPENDED = id(4), STAFF = id(11), MEMBER = id(13);
const SCHOOL_A = id(201);
const U = (n: number) => id(500 + n);
const Q = (n: number) => id(20000 + n);
const AT1 = "2026-02-10T10:00:00Z";

const MATH = id(9300), ENG = id(9400), M1 = id(9311), M2 = id(9312), E1 = id(9411);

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
  insert into public.markets values ('${GH}','Ghana'),('${OTHER_MARKET}','Elsewhere');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL_A}','School A','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status) values ('${ADMIN}','admin','active'),('${ADMIN2}','admin','active'),('${SUSPENDED}','admin','suspended'),('${STAFF}','user','active'),('${MEMBER}','user','active');
  insert into public.user_market_memberships values ('${MEMBER}','${GH}',true);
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
const NEW_FLAG = "flags.league_curriculum_deficiency";
const FLAGS = ["flags.league_hierarchy", "flags.league_evidence_ledger", "flags.league_scoring_policy", "flags.league_scoring_eligibility", "flags.league_scoring_mastery", "flags.league_curriculum_drilldown", "flags.league_curriculum_sufficiency", NEW_FLAG];
const newDb = async (upTo: string[]) => {
  const d = new PGlite();
  await d.exec(base); await d.exec(sources);
  for (const f of upTo) await d.exec(read(f));
  return d;
};
const fnHashes = async (d: PGlite) => (await d.query<any>(`select p.oid::regprocedure::text sig, md5(p.prosrc) h from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('quizbox_league','quizbox_core','public') order by 1`)).rows as { sig: string; h: string }[];

let TODAY = "";
const D = (n: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const P = (over: Record<string, unknown> = {}) => ({ sample_cap: 8, level_codes: ["B7", "B8"], required_subjects: [{ subject_node_id: MATH, weight: 60 }, { subject_node_id: ENG, weight: 40 }], ...over });

let seq = 0;
const mkPolicy = async () => { seq += 1; return (await call<any>(ADMIN, "select public.league_policy_create($1,$2,$3)", [GH, `pol-${seq}`, `Policy ${seq}`])).policy_id as string; };
const approveV = async (policy: string, params: unknown, day: number) => {
  const v = await call<any>(ADMIN, "select public.league_policy_draft($1,$2::jsonb,$3::date,null)", [policy, JSON.stringify(params), D(day)]);
  return call<any>(ADMIN2, "select public.league_policy_approve($1,null)", [v.version_id]);
};
const policyWith = async (params: unknown = P()) => (await approveV(await mkPolicy(), params, 0)).version_id as string;
// ---------------------------------------------------------------------------------------------------------------------------------- evidence
let nq = 0;
const newQ = async (node: string | null = null) => { nq += 1; await q("insert into public.questions(id, curriculum_node_id) values ($1,$2)", [Q(nq), node]); return Q(nq); };
let nref = 0;
const ev = async (learner: string, node: string | null, outcome = "CORRECT", o: { qid?: string; ind?: string; at?: string } = {}) => {
  nref += 1; const qid = o.qid ?? await newQ();
  await q("select quizbox_league.ledger_append($1::uuid,'ASSIGNMENT',$2,$3::timestamptz,$4,$5::numeric,1,$6::uuid,null,$7::uuid,null,$8,'CONTROLLED')",
    [learner, `r${nref}`, o.at ?? new Date(new Date(AT1).getTime() + nref * 60_000).toISOString(), outcome, outcome === "CORRECT" ? 1 : 0, qid, node, o.ind ?? "INDEPENDENT"]);
  return qid;
};
const Q_MIGRATION = "supabase/migrations/20261205090000_league_curriculum_remediation.sql";
const Q_ROLLBACK = "supabase/rollback/league_curriculum_remediation.sql";
const FLAG = "flags.league_curriculum_remediation";
const chain = [...CHAIN, MIGRATION];
const EVENT_TABLE = "quizbox_league.curriculum_remediation_events";
const PUBLISH_DATE = "2026-02-12T12:00:00Z";
const refreshSql = "select public.league_curriculum_remediation_refresh($1,$2,$3,$4)";
const countsSql = "select public.league_curriculum_remediation_counts($1,$2)";
const refresh = (who: string, node = M1, version = VER, when: string | null = null) =>
  call<{ status: string | null; changed: boolean }>(ADMIN, "select public.league_curriculum_remediation_refresh($1,$2,$3,$4,$5)", [version, P1, who, node, when]);
const counts = () => call<Record<string, number>>(ADMIN, countsSql, [VER, P1]);

async function publish(assignment: string, who: string, node = M1, published = PUBLISH_DATE, status = "published", target = "active") {
  const [{ id: membership }] = await q<{ id: string }>(
    "insert into public.class_memberships(student_user_id) values ($1) returning id", [who],
  );
  await q("insert into public.assignments(id,status,published_at,remediation_node_id) values ($1,$2,$3,$4)", [assignment, status, published, node]);
  await q("insert into public.assignment_targets values ($1,$2,$3)", [assignment, membership, target]);
}

async function dated(who: string, day: number, pattern: string, ind = "INDEPENDENT") {
  for (const [offset, result] of Array.from(pattern).entries()) {
    await ev(who, M1, result === "C" ? "CORRECT" : "INCORRECT", {
      at: new Date(Date.UTC(2026, 1, day, 10, offset)).toISOString(),
      ind,
    });
  }
}

let baseline: { sig: string; h: string }[];
let A = "", B = "", C = "", P1 = "", P_OTHER = "", VER = "";
beforeAll(async () => {
  db = await newDb(chain);
  baseline = await fnHashes(db);
  await db.exec(read(Q_MIGRATION));
  const makePeriod = async (market: string) =>
    (await q<{ id: string }>("insert into quizbox_league.academic_periods(market_id, academic_year, term, starts_on, ends_on) values ($1,'2025/2026',1,'2026-01-05','2026-04-10') returning id", [market]))[0].id;
  P1 = await makePeriod(GH);
  P_OTHER = await makePeriod(OTHER_MARKET);
  [A, B, C] = [U(1), U(2), U(3)];
  for (const who of [A, B, C, U(4)]) {
    await q("insert into public.profiles(id,role,status) values ($1,'student','active')", [who]);
    await q("insert into quizbox_league.learner_enrolments(learner_user_id,market_id,institution_id,level_code,valid_from,verification,source) values ($1,$2,$3,'B7','2025-09-01','VERIFIED','ADMIN')", [who, GH, SCHOOL_A]);
  }
  await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'),($2,null,'subject','English'),($3,$1,'topic','Number'),($4,$2,'topic','Reading'),($5,$1,'topic','Algebra')", [MATH, ENG, M1, E1, M2]);
  for (const key of [...FLAGS, FLAG]) await flag(key, true);
  await q("update public.platform_settings set value='false'::jsonb where key=$1", [FLAG]);
  TODAY = (await q<{ d_today: string }>("select ((now() at time zone 'UTC')::date)::text as d_today"))[0].d_today;
  VER = await policyWith();
  await flag(FLAG, true);
  await dated(A, 10, "W");
  await dated(A, 11, "WW");
  await dated(B, 10, "WWW");
  await dated(C, 10, "C");
  await dated(C, 11, "CC");
}, 180_000);
afterAll(async () => { await db.close(); });

describe("slice Q curriculum remediation", () => {
  it("requires slice P and the existing recipient columns", async () => {
    const d = await newDb(CHAIN);
    try {
      await expect(d.exec(read(Q_MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/);
      await d.exec("rollback");
      await d.exec(read(MIGRATION));
      await d.exec("alter table public.assignment_targets rename column membership_id to unexpected");
      await expect(d.exec(read(Q_MIGRATION))).rejects.toThrow(/LG_SOURCE_SHAPE/);
    } finally { await d.close(); }
  });

  it("installs off, starts empty, preserves existing function bodies and can roll back and reapply", async () => {
    const d = await newDb(chain);
    try {
      const before = await fnHashes(d);
      await d.exec(read(Q_MIGRATION));
      expect((await d.query("select value from public.platform_settings where key=$1", [FLAG])).rows).toEqual([{ value: false }]);
      expect((await d.query("select count(*)::integer as records from quizbox_league.curriculum_remediation_events")).rows).toEqual([{ records: 0 }]);
      const after = new Map((await fnHashes(d)).map(({ sig, h }) => [sig, h]));
      for (const old of before) expect(after.get(old.sig), old.sig).toBe(old.h);
      await d.exec(read(Q_ROLLBACK));
      expect(await fnHashes(d)).toEqual(before);
      expect((await d.query("select value from public.platform_settings where key=$1", [FLAG])).rows).toEqual([]);
      expect((await d.query("select to_regclass('quizbox_league.curriculum_remediation_events') as table_name")).rows).toEqual([{ table_name: null }]);
      await d.exec(read(Q_MIGRATION));
    } finally { await d.close(); }
    const hashes = new Map((await fnHashes(db)).map(({ sig, h }) => [sig, h]));
    for (const old of baseline) expect(hashes.get(old.sig), old.sig).toBe(old.h);
  });

  it("gates both RPCs on every prerequisite, refuses non-admins and keeps storage private", async () => {
    for (const key of [...FLAGS, FLAG]) {
      await flag(key, false);
      await bad(ADMIN, refreshSql, [VER, P1, A, M1], /QB_FEATURE_DISABLED/);
      await bad(ADMIN, countsSql, [VER, P1], /QB_FEATURE_DISABLED/);
      await flag(key, true);
    }
    for (const who of [A, STAFF, MEMBER, SUSPENDED]) {
      await bad(who, refreshSql, [VER, P1, A, M1], /LG_NOT_AUTHORISED/);
      await bad(who, countsSql, [VER, P1], /LG_NOT_AUTHORISED/);
    }
    await bad(null, refreshSql, [VER, P1, A, M1], /permission denied/);
    await bad(null, countsSql, [VER, P1], /permission denied/);
    const [storage] = await q("select relrowsecurity as rls, has_table_privilege('authenticated',oid,'SELECT') as readable, has_table_privilege('authenticated',oid,'INSERT') as writable from pg_class where oid=$1::regclass", [EVENT_TABLE]);
    expect(storage).toEqual({ rls: true, readable: false, writable: false });
    const helpers = await q("select proname, has_function_privilege('authenticated',oid,'EXECUTE') as allowed from pg_proc where proname in ('require_remediation_admin','guard_curriculum_remediation_events','curriculum_remediation_scope')");
    expect(helpers).toHaveLength(3);
    expect(helpers.every((r) => !r.allowed)).toBe(true);
    expect(await count(EVENT_TABLE)).toBe(0);
  });

  it("checks missing, unknown and cross-market arguments", async () => {
    await bad(ADMIN, refreshSql, [VER, P1, null, M1], /LG_ARGUMENT_REQUIRED/);
    await bad(ADMIN, refreshSql, [VER, P1, A, null], /LG_ARGUMENT_REQUIRED/);
    await bad(ADMIN, refreshSql, [VER, P1, A, id(3)], /LG_NODE_NOT_IN_POLICY/);
    await bad(ADMIN, countsSql, [null, P1], /LG_ARGUMENT_REQUIRED/);
    await bad(ADMIN, countsSql, [VER, null], /LG_ARGUMENT_REQUIRED/);
    await bad(ADMIN, countsSql, [id(3), P1], /LG_POLICY_VERSION_NOT_FOUND/);
    await bad(ADMIN, countsSql, [VER, id(3)], /LG_PERIOD_NOT_FOUND/);
    await bad(ADMIN, countsSql, [VER, P_OTHER], /LG_PERIOD_MARKET/);
  });

  it("opens only on a sufficient deficiency and does not create duplicate events", async () => {
    expect(await refresh(B)).toMatchObject({ status: null, changed: false });
    await dated(B, 11, "CCC");
    expect(await refresh(B)).toMatchObject({ status: null, changed: false });
    expect(await refresh(C)).toMatchObject({ status: null, changed: false });
    expect(await refresh(A, M2)).toMatchObject({ status: null, changed: false });
    expect(await refresh(A)).toMatchObject({ status: "OPEN", changed: true });
    expect(await refresh(A)).toMatchObject({ status: "OPEN", changed: false });
    expect(await counts()).toEqual({ total: 1, OPEN: 1, ASSIGNED: 0, IMPROVING: 0, RESOLVED: 0, REOPENED: 0 });
  });

  it("assigns only the qualifying post-finding, published, targeted assignment", async () => {
    await publish(id(901), B);
    await publish(id(902), A, M2);
    await publish(id(903), A, M1, "2026-02-09T10:00:00Z");
    await publish(id(904), A, M1, PUBLISH_DATE, "draft");
    await publish(id(905), A, M1, PUBLISH_DATE, "published", "inactive");
    await publish(id(906), A, M1, "2026-04-10T00:00:00Z");
    expect(await refresh(A)).toMatchObject({ status: "OPEN", changed: false });
    await publish(id(907), A);
    expect(await refresh(A)).toMatchObject({ status: "ASSIGNED", changed: true });
    expect(await refresh(A)).toMatchObject({ status: "ASSIGNED", changed: false });
    expect(await q(`select assignment_id from ${EVENT_TABLE} where status='ASSIGNED'`)).toEqual([{ assignment_id: id(907) }]);
  });

  it("requires new eligible evidence, marks improvement below verified, and freezes the opening rules", async () => {
    await dated(A, 13, "CCC", "ASSISTED");
    await dated(A, 14, "CC");
    expect(await refresh(A)).toMatchObject({ status: "ASSIGNED", changed: false });
    await dated(A, 15, "W");
    expect(await refresh(A)).toMatchObject({ status: "IMPROVING", changed: true });
    expect(await refresh(A)).toMatchObject({ status: "IMPROVING", changed: false });
    await call(ADMIN, "select public.league_curriculum_thresholds_set($1,$2::jsonb,$3::date,$4)", [
      GH, JSON.stringify({ schema_version: 1, min_distinct_questions: 9, min_distinct_days: 3, verified_accuracy_pct: 95, deficiency_accuracy_pct: 50, independent_share_pct: 0 }), "2035-01-01", "Test a later curriculum threshold",
    ]);
    await dated(A, 16, "CCC");
    expect(await refresh(A, M1, VER, "2035-01-02")).toMatchObject({ status: "RESOLVED", changed: true });
    expect(await refresh(A)).toMatchObject({ status: "RESOLVED", changed: false });
  });

  it("reopens only on a fresh sufficient deficiency after the resolution and reports only current counts", async () => {
    await dated(A, 18, "WWW");
    expect(await refresh(A)).toMatchObject({ status: "RESOLVED", changed: false });
    await dated(A, 19, "W");
    expect(await refresh(A)).toMatchObject({ status: "REOPENED", changed: true });
    expect(await refresh(A)).toMatchObject({ status: "REOPENED", changed: false });
    expect(await counts()).toEqual({ total: 1, OPEN: 0, ASSIGNED: 0, IMPROVING: 0, RESOLVED: 0, REOPENED: 1 });
    expect((await q(`select status from ${EVENT_TABLE} order by id`)).map((r) => r.status)).toEqual(["OPEN", "ASSIGNED", "IMPROVING", "RESOLVED", "REOPENED"]);
    expect(await count(EVENT_TABLE)).toBe(5);
    await flag(FLAG, false);
    await bad(ADMIN, refreshSql, [VER, P1, A, M1], /QB_FEATURE_DISABLED/);
    expect(await count(EVENT_TABLE)).toBe(5);
    await flag(FLAG, true);
  });

  it("keeps event rows immutable and respects profile deletion", async () => {
    await expect(q(`update ${EVENT_TABLE} set status='OPEN'`)).rejects.toThrow(/LG_REMEDIATION_APPEND_ONLY/);
    await expect(q(`delete from ${EVENT_TABLE}`)).rejects.toThrow(/LG_REMEDIATION_APPEND_ONLY/);
    await expect(q(`truncate ${EVENT_TABLE}`)).rejects.toThrow(/LG_REMEDIATION_APPEND_ONLY/);
    await q("delete from public.profiles where id=$1", [A]);
    expect(await counts()).toEqual({ total: 0, OPEN: 0, ASSIGNED: 0, IMPROVING: 0, RESOLVED: 0, REOPENED: 0 });
  });
});
