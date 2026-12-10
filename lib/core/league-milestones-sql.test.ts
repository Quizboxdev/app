import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";

// Academic League, Phase 10 slice H: next milestones and locked or achievable badges. The hierarchy, badge registry and milestones migrations are applied
// unchanged on isolated PostgreSQL. Accounts, schools, classes and the quizbox_core helpers are stand-ins (as in league-hierarchy-sql.test.ts); the scoring policy
// versions, stored results, curriculum nodes and remediation events are STAND-INS with the columns the reader uses. Integration with those real tables is NOT proven here.
const HIERARCHY = "supabase/migrations/20261204100000_league_hierarchy_foundation.sql";
const REGISTRY = "supabase/migrations/20261208020000_league_badge_registry.sql";
const MIGRATION = "supabase/migrations/20261210110000_league_milestones.sql";
const ROLLBACK = "supabase/rollback/league_milestones.sql";

const GH = id(1001);
const ADMIN = id(1), GUARDIAN = id(21), STRANGER = id(22), AMA = id(101), KOFI = id(102), ESI = id(103), YAW = id(104);
const SCHOOL_A = id(201), SCHOOL_B = id(202), CLASS_A8 = id(301), REGION = id(351);
const P_OLD = id(401), P_LAST = id(402), P_NOW = id(403);
const NODE_A = id(701), NODE_B = id(702);

const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text);
  create table public.markets(id uuid primary key, name text);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text);
  create table public.account_relationships(source_user_id uuid, target_user_id uuid, status text, can_view_progress boolean, consent_status text, valid_from timestamptz default now() - interval '1 day', valid_until timestamptz);
  create table public.audit_logs(id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text, entity_type text, entity_id uuid, status text, details jsonb, created_at timestamptz default now());
  create table public.platform_settings(key text not null, value jsonb not null, description text, scope_type text not null default 'global', scope_id uuid);
  create table public.curriculum_nodes(id uuid primary key, parent_id uuid, node_type text, title text);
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
  insert into public.profiles values ('${ADMIN}','admin','active'),('${GUARDIAN}','user','active'),('${STRANGER}','user','active'),('${AMA}','user','active'),('${KOFI}','user','active'),('${ESI}','user','active'),('${YAW}','user','active');
  insert into public.markets values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true);
  insert into public.institutions(id,name,verified_at) values ('${SCHOOL_A}','School A',now()),('${SCHOOL_B}','School B',now());
  insert into public.classes values ('${CLASS_A8}','${SCHOOL_A}','B8');
  insert into public.account_relationships values ('${GUARDIAN}','${AMA}','active',true,'granted',now() - interval '1 day',null);
  insert into public.curriculum_nodes values ('${NODE_A}',null,'topic','Fractions'),('${NODE_B}',null,'topic','Photosynthesis');
`;

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const read_ = async (learner: string) => (await db.query<{ c: any }>("select public.league_milestones($1) c", [learner])).rows[0].c;
const of = async (learner: string, as_ = learner) => { await as(as_); return read_(learner); };
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const setFlag = (key: string, value: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(value)]);
const badge = (r: any, key: string) => r.badges.find((b: any) => b.definition_key === key);
const codes = (r: any) => r.milestones.map((m: any) => (m.definition_key ? `${m.code}:${m.definition_key}` : m.code));

let awards = 0;
const award = (recipient: string, key: string, rank: number, level: string, status = "FINALIZED") => {
  awards += 1;
  return q(
    `insert into quizbox_league.badge_awards(credential_id, recipient_user_id, definition_id, material, rank_band, exact_rank, rank_colours, achievement_category, market_id, level_code, eligible_cohort, ranking_snapshot_ref, artwork_template_version, source_fingerprint, created_by, verification_status, revoked_at, revocation_reason)
     select $1, $2, d.id, d.material, 'QUALIFYING', $4, '["RED"]'::jsonb, 'Overall', $6, $5, 45, $1, 'qbadge-v1', 'x', $7, $8, case when $8 = 'REVOKED' then now() end, case when $8 = 'REVOKED' then 'private administrative reason' end
     from quizbox_league.badge_definitions d where d.definition_key = $3`,
    ["QB-" + String(awards).padStart(20, "0"), recipient, key, rank, level, GH, ADMIN, status]);
};
const result = (learner: string, period: string, value: number | null, status = "OFFICIAL", revision = 1, index = "QMI") => q(
  "insert into quizbox_league.index_results(learner_user_id, index_code, period_id, status, value, revision_no, computed_at) values ($1,$2,$3,$4,$5,$6::integer, now() - interval '10 days' + ($6::integer * interval '1 hour'))",
  [learner, index, period, status, value, revision]);
const remediation = (learner: string, node: string, status: string) => q("insert into quizbox_league.curriculum_remediation_events(learner_user_id, node_id, status) values ($1,$2,$3)", [learner, node, status]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(read(HIERARCHY));
  await db.exec("create table quizbox_league.scoring_policy_versions(id uuid primary key)");
  await db.exec(read(REGISTRY));
  await db.exec(`
    create table quizbox_league.index_results(id uuid primary key default gen_random_uuid(), learner_user_id uuid, index_code text, period_id uuid, status text, value numeric, revision_no integer, computed_at timestamptz);
    create table quizbox_league.curriculum_remediation_events(id bigint generated always as identity primary key, learner_user_id uuid, node_id uuid, status text);
    insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values
      ('${P_OLD}','${GH}','2025/2026',1,current_date - 500,current_date - 400), ('${P_LAST}','${GH}','2025/2026',3,current_date - 200,current_date - 100),
      ('${P_NOW}','${GH}','2026/2027',1,current_date - 30,current_date + 60);
    insert into quizbox_league.regions(id, market_id, key, name) values ('${REGION}','${GH}','greater-accra','Greater Accra');
    insert into quizbox_league.institution_geo(institution_id, market_id, region_id, source) values ('${SCHOOL_A}','${GH}','${REGION}','ADMIN');
    insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, class_id, level_code, valid_from, valid_to, verification, source, end_reason) values
      ('${AMA}','${GH}','${SCHOOL_A}',null,'B7',current_date - 600,current_date - 150,'VERIFIED','ADMIN','PROMOTION'),
      ('${AMA}','${GH}','${SCHOOL_A}','${CLASS_A8}','B8',current_date - 150,null,'VERIFIED','PROMOTION',null),
      ('${KOFI}','${GH}','${SCHOOL_B}',null,'B8',current_date - 90,null,'VERIFIED','ADMIN',null),
      ('${ESI}','${GH}',null,null,'B8',current_date - 600,null,'SELF_DECLARED','ADMIN',null);
  `);
  await db.exec(read(MIGRATION));
}, 60_000);
afterAll(async () => { await db.close(); });

describe("switched off", () => {
  it("is seeded off and refused until its own flag and all three dependencies are on", async () => {
    expect((await q("select value from public.platform_settings where key='flags.league_milestones_v1'"))[0].value).toBe(false);
    await q("insert into public.platform_settings(key,value) values ('flags.league_scoring_results','false'::jsonb),('flags.league_curriculum_remediation','false'::jsonb)");
    for (const key of ["flags.league_milestones_v1", "flags.league_hierarchy", "flags.league_badge_issuance", "flags.league_scoring_results"]) {
      await as(AMA);
      await err("select public.league_milestones($1)", [AMA], /QB_FEATURE_DISABLED/);
      await setFlag(key, true);
    }
    expect((await of(AMA)).authorized).toBe(true);
  });
  it("gives browsers no table access and anonymous callers no function", async () => {
    await as(AMA);
    await err("select * from quizbox_league.badge_awards", [], /permission denied/);
    await err("select quizbox_league.require_milestones_on()", [], /permission denied/);
    await as(null);
    await err("select public.league_milestones($1)", [AMA], /permission denied/);
  });
});

describe("who can read", () => {
  it("the learner, a consented guardian and an administrator; nobody else", async () => {
    expect((await of(AMA)).authorized).toBe(true);
    expect((await of(AMA, GUARDIAN)).authorized).toBe(true);
    expect((await of(AMA, ADMIN)).authorized).toBe(true);
    const denied = { authorized: false, badges: [], milestones: [], next: null, counts: null };
    expect(await of(AMA, STRANGER)).toEqual(denied);
    expect(await of(AMA, KOFI)).toEqual(denied);
    await q("update public.account_relationships set consent_status = 'pending'");
    expect(await of(AMA, GUARDIAN)).toEqual(denied);
    await q("update public.account_relationships set consent_status = 'granted'");
    await as(AMA);
    await err("select public.league_milestones(null)", [], /LG_ARGUMENT_REQUIRED/);
  });
});

describe("locked and achievable badges", () => {
  it("a learner with a verified class in a mapped region can work towards every offered badge", async () => {
    const r = await of(AMA);
    expect(r.badges.map((b: any) => [b.definition_key, b.state, b.reason])).toEqual([
      ["CLASS_BRONZE", "ACHIEVABLE", null], ["SCHOOL_SILVER", "ACHIEVABLE", null], ["REGION_GOLD", "ACHIEVABLE", null],
      ["NATIONAL_SUBJECT_GOLD", "LOCKED", "NOT_OFFERED_YET"], ["NATIONAL_OVERALL_DIAMOND", "ACHIEVABLE", null],
    ]);
    expect(r.counts).toEqual({ earned: 0, achievable: 4, locked: 1 });
    expect(r.level_code).toBe("B8");
  });
  it("says why a badge is locked: no class, no region, or no verified school", async () => {
    const kofi = await of(KOFI);
    expect(badge(kofi, "CLASS_BRONZE").reason).toBe("NEEDS_CLASS");
    expect(badge(kofi, "REGION_GOLD").reason).toBe("NEEDS_REGION");
    expect(badge(kofi, "SCHOOL_SILVER").state).toBe("ACHIEVABLE");
    for (const learner of [ESI, YAW]) {
      const r = await of(learner);
      expect(r.counts).toEqual({ earned: 0, achievable: 0, locked: 5 });
      expect(badge(r, "SCHOOL_SILVER").reason).toBe("NEEDS_VERIFIED_ENROLMENT");
      expect(codes(r)).toEqual(["FIRST_OFFICIAL_RANKING", "FIRST_BADGE"]);
    }
  });
  it("hides a retired definition", async () => {
    await q("update quizbox_league.badge_definitions set status = 'RETIRED' where definition_key = 'REGION_GOLD'");
    expect(badge(await of(AMA), "REGION_GOLD")).toBeUndefined();
    await q("update quizbox_league.badge_definitions set status = 'APPROVED' where definition_key = 'REGION_GOLD'");
  });
});

describe("the next milestone", () => {
  it("starts with the first official ranking and the first badge, then the Top 40 of each open badge", async () => {
    const r = await of(AMA);
    expect(codes(r)).toEqual(["FIRST_OFFICIAL_RANKING", "FIRST_BADGE", "ENTER_TOP_40:CLASS_BRONZE", "ENTER_TOP_40:SCHOOL_SILVER", "ENTER_TOP_40:REGION_GOLD", "ENTER_TOP_40:NATIONAL_OVERALL_DIAMOND"]);
    expect(r.next).toEqual({ code: "FIRST_OFFICIAL_RANKING" });
  });
  it("counts only a finished term whose latest result is official and had a verified enrolment", async () => {
    await result(AMA, P_NOW, 90);                     // the term still running
    await result(AMA, P_LAST, 55, "OFFICIAL", 1);
    await result(AMA, P_LAST, null, "PROVISIONAL", 2); // the later result replaced it
    await result(AMA, P_LAST, 99, "OFFICIAL", 1, "QPI");
    await result(ESI, P_LAST, 70);                     // self-declared enrolment only
    expect(codes(await of(AMA))[0]).toBe("FIRST_OFFICIAL_RANKING");
    expect(codes(await of(ESI))[0]).toBe("FIRST_OFFICIAL_RANKING");
    await result(AMA, P_OLD, 61.5);
    const r = await of(AMA);
    expect(codes(r)[0]).toBe("FIRST_BADGE");
    // The only official term is from the learner's earlier level, so there is no personal best at this one.
    expect(codes(r)).not.toContain("PERSONAL_BEST");
  });
  it("offers the personal best at the current level as the figure to beat", async () => {
    await result(AMA, P_LAST, 72.25, "OFFICIAL", 3);
    const best = (await of(AMA)).milestones.at(-1);
    expect(best).toEqual({ code: "PERSONAL_BEST", value: 72.25, period: { academic_year: "2025/2026", term: 3 } });
  });
  it("moves up one band at a time from the learner's own finalized rank, and ignores revoked, superseded and other-level awards", async () => {
    await award(AMA, "CLASS_BRONZE", 35, "B8");
    await award(AMA, "SCHOOL_SILVER", 25, "B8");
    await award(AMA, "REGION_GOLD", 12, "B8");
    await award(AMA, "NATIONAL_OVERALL_DIAMOND", 2, "B8", "REVOKED");
    await award(AMA, "NATIONAL_OVERALL_DIAMOND", 3, "B8", "SUPERSEDED");
    await award(AMA, "NATIONAL_OVERALL_DIAMOND", 1, "B7");
    const r = await of(AMA);
    expect(r.counts).toEqual({ earned: 3, achievable: 1, locked: 1 });
    expect(badge(r, "CLASS_BRONZE")).toMatchObject({ state: "EARNED", best_rank: 35, reason: null });
    expect(badge(r, "NATIONAL_OVERALL_DIAMOND")).toMatchObject({ state: "ACHIEVABLE", best_rank: null });
    expect(r.milestones.filter((m: any) => m.definition_key).map((m: any) => [m.definition_key, m.code, m.target_rank])).toEqual([
      ["CLASS_BRONZE", "UNLOCK_YELLOW", 30], ["SCHOOL_SILVER", "UNLOCK_GREEN", 20], ["REGION_GOLD", "UNLOCK_BLUE", 10], ["NATIONAL_OVERALL_DIAMOND", "ENTER_TOP_40", 40],
    ]);
    expect(codes(r)).not.toContain("FIRST_BADGE");
    expect(JSON.stringify(r)).not.toContain("private administrative reason");
  });
  it("aims for the Top 3, then first place, and has nothing above first", async () => {
    await award(AMA, "CLASS_BRONZE", 7, "B8");
    await award(AMA, "SCHOOL_SILVER", 3, "B8");
    await award(AMA, "REGION_GOLD", 1, "B8");
    const steps = (await of(AMA)).milestones.filter((m: any) => m.definition_key).map((m: any) => [m.definition_key, m.code, m.target_rank]);
    expect(steps.slice(0, 2)).toEqual([["CLASS_BRONZE", "REACH_TOP_3", 3], ["SCHOOL_SILVER", "REACH_FIRST", 1]]);
    expect(steps.map((s: any) => s[0])).not.toContain("REGION_GOLD");
  });
  it("lists open topics only while remediation is on, newest first, at most three and never a resolved one", async () => {
    await remediation(AMA, NODE_A, "OPEN");
    await remediation(AMA, NODE_B, "OPEN");
    await remediation(AMA, NODE_B, "RESOLVED");
    await remediation(KOFI, NODE_B, "OPEN");
    expect(codes(await of(AMA))).not.toContain("IMPROVE_TOPIC");
    await setFlag("flags.league_curriculum_remediation", true);
    const r = await of(AMA);
    expect(r.milestones.filter((m: any) => m.code === "IMPROVE_TOPIC")).toEqual([{ code: "IMPROVE_TOPIC", topic: "Fractions" }]);
    await setFlag("flags.league_curriculum_remediation", false);
  });
});

describe("what it never returns", () => {
  it("has an exact key set, no other learner, no cohort of others, and writes nothing", async () => {
    const before = (await q("select (select count(*) from public.audit_logs)::int a, (select count(*) from quizbox_league.badge_awards)::int b"))[0];
    const r = await of(AMA);
    expect(Object.keys(r).sort()).toEqual(["authorized", "badges", "counts", "learner_user_id", "level_code", "milestones", "next"]);
    expect(Object.keys(r.badges[0]).sort()).toEqual(["best_rank", "definition_key", "label", "material", "maximum_rank", "minimum_cohort", "reason", "scope", "state"]);
    const text = JSON.stringify(r);
    for (const other of [KOFI, ESI, YAW, SCHOOL_A, CLASS_A8]) expect(text).not.toContain(other);
    expect(text).not.toContain("eligible_cohort");
    expect(text).not.toContain("QB-");
    expect((await q("select (select count(*) from public.audit_logs)::int a, (select count(*) from quizbox_league.badge_awards)::int b"))[0]).toEqual(before);
  });
});

describe("rollback", () => {
  it("removes the reader and the flag, leaves the awards, and installs again", async () => {
    const n = (await q("select count(*)::int n from quizbox_league.badge_awards"))[0].n;
    await db.exec(read(ROLLBACK));
    expect((await q("select count(*)::int n from pg_proc where proname in ('league_milestones','require_milestones_on')"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_milestones_v1'"))[0].n).toBe(0);
    expect((await q("select count(*)::int n from quizbox_league.badge_awards"))[0].n).toBe(n);
    await db.exec(read(MIGRATION));
    await db.exec(read(MIGRATION));
    expect((await q("select count(*)::int n from public.platform_settings where key='flags.league_milestones_v1'"))[0].n).toBe(1);
  });
});
