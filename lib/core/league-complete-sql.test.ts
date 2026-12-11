import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { id, read } from "./interschool-fixture";
import { ADMIN, ADMIN2, AMA, base, CHAIN, CLOSED, GH, GUARDIAN, KOFI, L, POLICY, SCHOOL, STRANGER, UNCONSENTED, VERSION } from "./league-chain-fixture";

// Re-marking, national subject badges, the Hall of Fame, special achievements, certificates and the new notices: the real League migrations
// on isolated PostgreSQL with STAND-IN public tables. Nothing here has been run on Preview or Production.
const migration = (n: string) => `supabase/migrations/${n}.sql`;
const BEFORE = [
  "20261205050000_league_scoring_review", "20261205060000_league_curriculum_drilldown", "20261205070000_league_curriculum_sufficiency", "20261205080000_league_curriculum_deficiency",
  "20261205090000_league_curriculum_remediation", "20261212010000_league_integrity", "20261213010000_league_badge_qualify_fix", "20261214010000_league_badge_issue_run",
  "20261215010000_league_publication_safeguards", "20261216010000_league_badge_notices", "20261217010000_league_badge_verification", "20261218010000_league_results_console",
].map(migration);
const NEW = ["20261219010000_league_remark", "20261219020000_league_subject_badges", "20261219030000_league_honours", "20261219040000_league_certificates", "20261219050000_league_notices"].map(migration);
const FLAGS = ["flags.league_remark_v1", "flags.league_subject_badges_v1", "flags.league_hall_of_fame_v1", "flags.league_special_awards_v1", "flags.league_certificates_v1", "flags.league_notices_v2"];
const MATH = id(801), TOPIC = id(802), Q1 = id(901), Q2 = id(902), CQ = id(950), CA = id(960);

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const call = async <T = any>(user: string | null, sql: string, params: unknown[] = []) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
  try { return Object.values((await db.query<Record<string, unknown>>(sql, params)).rows[0] ?? {})[0] as T; } finally { await db.exec("reset role"); }
};
const flag = (key: string, on: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(on)]);
const compute = (reason: string | null = null) => call<any>(ADMIN, "select public.league_results_compute_batch($1,$2,null,$3,50)", [VERSION, CLOSED, reason]);
const remarkPreview = (user = ADMIN, correct = "B") => call<any>(user, "select public.league_remark_preview($1,$2)", [Q2, correct]);
const remark = (expected: number, correct = "B", reason = "the marked answer was wrong", user = ADMIN) => call<any>(user, "select public.league_remark_apply($1,$2,$3,$4)", [Q2, correct, reason, expected]);
const subjectPreview = (user = ADMIN) => call<any>(user, "select public.league_subject_badge_preview($1,$2,'B7',$3)", [VERSION, CLOSED, MATH]);
const counted = async (learner: string) => (await q<any>("select sum(marks_awarded)::int m from quizbox_league.eligibility_rows((select parameters from quizbox_league.scoring_policy_versions where id=$1),$2,$3,$4) where counted", [VERSION, GH, CLOSED, learner]))[0].m;
const qmi = async (learner: string) => Number((await q<any>("select value from quizbox_league.index_results where learner_user_id=$1 and index_code='QMI' order by revision_no desc limit 1", [learner]))[0].value);
const withdrawAwards = (where: string, value: string) => q(`update quizbox_league.badge_awards set verification_status='REVOKED', revoked_at=now(), revoked_by='${ADMIN}', revocation_reason='withdrawn for the test' where ${where}=$1`, [value]);
const restoreAwards = (where: string, value: string) => q(`update quizbox_league.badge_awards set verification_status='FINALIZED', revoked_at=null, revoked_by=null, revocation_reason=null where ${where}=$1`, [value]);
const notices = (learner: string) => q<any>("select title, message, link, type from public.notifications where recipient_user_id=$1 order by created_at, id", [learner]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(`alter table public.profiles add column email text;
    alter table public.assignments add column status text, add column published_at timestamptz, add column remediation_node_id uuid;
    create table public.assignment_targets(assignment_id uuid, membership_id uuid, status text);
    alter table public.class_memberships add column id uuid default gen_random_uuid();
    create table public.notifications(id uuid primary key default gen_random_uuid(), recipient_user_id uuid, recipient_profile_id uuid, recipient_email text, recipient_role text not null,
      type text not null, title text not null, message text not null, link text, entity_type text, entity_id uuid, category text not null default 'system', created_at timestamptz not null default clock_timestamp());`);
  for (const f of [...CHAIN, ...BEFORE, ...NEW, ...NEW]) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%' and key <> all($1)", [FLAGS]);
  await q("insert into public.curriculum_nodes values ($1,null,'subject','Mathematics'), ($2,$1,'topic','Fractions')", [MATH, TOPIC]);
  await q("insert into public.questions(id, curriculum_node_id) values ($1,$3), ($2,$3)", [Q1, Q2, TOPIC]);
  await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',1,current_date - 200,current_date - 100)", [CLOSED, GH]);
  await q("insert into quizbox_league.scoring_policies(id, market_id, code, name, created_by) values ($1,$2,'pol','Policy',$3)", [POLICY, GH, ADMIN]);
  await q(`insert into quizbox_league.scoring_policy_versions(id, policy_id, version_no, status, parameters, effective_from, content_hash, drafted_by, contributors, decided_by, decided_at)
           values ($1,$2,1,'APPROVED',$3::jsonb,current_date - 300,'hash',$4::uuid,array[$4::uuid],$5,now())`,
    [VERSION, POLICY, JSON.stringify({ sample_cap: 2, level_codes: ["B7"], required_subjects: [{ subject_node_id: MATH, weight: 100 }] }), ADMIN, ADMIN2]);
  // Every learner answers Q1 right (key A). On Q2 the key said C: learners 1 to 5 chose B (the true answer), the rest D. Lower numbers finished earlier.
  for (let n = 1; n <= 11; n++) {
    await q("insert into quizbox_league.learner_enrolments(learner_user_id, market_id, institution_id, level_code, valid_from, verification, source) values ($1,$2,$3,'B7',current_date - 300,'VERIFIED','SCHOOL_STAFF')", [L(n), GH, SCHOOL]);
    for (const [index, question, chosen, outcome, marks] of [[1, Q1, "A", "CORRECT", 1], [2, Q2, n <= 5 ? "B" : "D", "INCORRECT", 0]] as const) {
      const response = id(2000 + n * 10 + index);
      await q("insert into public.responses(id, attempt_id, question_id, selected_answer, is_correct, marks_awarded) values ($1,$2,$3,$4,$5,$6)", [response, id(3000 + n), question, chosen, marks === 1, marks]);
      await q("select quizbox_league.ledger_append($1,'ASSIGNMENT',$2,(current_date - 150)::timestamptz + make_interval(mins => $7),$3,$4,1,$5,null,$6,$7,'INDEPENDENT','CONTROLLED')", [L(n), response, outcome, marks, question, TOPIC, n]);
    }
  }
}, 180_000);
afterAll(async () => { await db.close(); });

describe("ships off", () => {
  it("seeds every switch false, and every new function refuses", async () => {
    expect((await q<any>("select value from public.platform_settings where key = any($1)", [FLAGS])).map((r) => r.value)).toEqual(FLAGS.map(() => false));
    for (const sql of [`select public.league_remark_preview('${Q2}','B')`, `select public.league_remark_apply('${Q2}','B','a long enough reason',0)`, "select public.league_subject_badge_options()",
      "select public.league_hall_of_fame()", "select public.league_special_admin()", `select public.league_special_mine('${AMA}')`, `select public.league_badge_certificate('${id(1)}')`,
      "select public.league_notice_preference()", "select public.league_notice_preference_set(false)"]) {
      await expect(call(ADMIN, sql), sql).rejects.toThrow(/QB_FEATURE_DISABLED/);
    }
  });

  it("works results out as before: no subject results and no new notices", async () => {
    expect(await compute()).toMatchObject({ learners: 11, subject_results: 0 });
    expect((await q<any>("select count(*)::int n from quizbox_league.subject_results"))[0].n).toBe(0);
    expect((await q<any>("select count(*)::int n from public.notifications"))[0].n).toBe(0);
    expect(await qmi(AMA)).toBe(50);
  });

  it("gives no browser role the private tables or helpers", async () => {
    for (const table of ["answer_corrections", "subject_results", "special_definitions", "special_awards", "notice_log", "notice_preferences"]) {
      await expect(call(ADMIN, `select count(*) from quizbox_league.${table}`)).rejects.toThrow(/permission denied/);
    }
    await expect(call(ADMIN, `select quizbox_league.send_notice('${AMA}','X','x','t','m','/')`)).rejects.toThrow(/permission denied/);
    await expect(call(null, "select public.league_hall_of_fame()")).rejects.toThrow(/permission denied/);
  });
});

describe("re-marking", () => {
  beforeAll(() => flag("flags.league_remark_v1", true));

  it("is for administrators, and says what would change", async () => {
    await expect(remarkPreview(GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    await expect(remark(5, "B", "a long enough reason", GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    expect(await remarkPreview()).toMatchObject({ answers: 11, to_change: 5, becoming_correct: 5, becoming_incorrect: 0, learners: 5, cannot_remark: 0, unanswered: 0, terms: [{ term: 1, answers: 5 }] });
  });

  it("refuses a stale count and a short reason, and changes nothing", async () => {
    await expect(remark(4)).rejects.toThrow(/LG_QUESTION_IMPACT_CHANGED/);
    await expect(remark(5, "B", "wrong")).rejects.toThrow(/LG_QUESTION_REASON_REQUIRED/);
    await expect(remarkPreview(ADMIN, "E")).rejects.toThrow(/LG_ARGUMENT_REQUIRED/);
    expect(await counted(AMA)).toBe(1);
  });

  it("adds corrections without touching the ledger, and results follow with a reason", async () => {
    const before = await q("select * from quizbox_league.evidence_ledger order by id");
    expect(await remark(5)).toMatchObject({ changed: 5 });
    expect(await q("select * from quizbox_league.evidence_ledger order by id")).toEqual(before);
    expect(await counted(AMA)).toBe(2);
    expect(await counted(L(7))).toBe(1);
    expect(await compute("answer to question 2 corrected")).toMatchObject({ learners: 11 });
    expect(await qmi(AMA)).toBe(100);
    expect(await qmi(L(7))).toBe(50);
    expect(await remarkPreview()).toMatchObject({ to_change: 0 });
    await expect(q("update quizbox_league.answer_corrections set outcome='INCORRECT'")).rejects.toThrow(/LG_LEDGER_IMMUTABLE/);
    await expect(q("delete from quizbox_league.answer_corrections")).rejects.toThrow(/LG_LEDGER_IMMUTABLE/);
  });

  it("can correct a correction, and the latest one counts", async () => {
    expect(await remark(11, "D")).toMatchObject({ changed: 11, becoming_correct: 6, becoming_incorrect: 5 });
    expect(await counted(AMA)).toBe(1);
    expect(await remark(11, "B", "back to the right answer")).toMatchObject({ changed: 11 });
    expect(await counted(AMA)).toBe(2);
    await compute("back to the right answer");
  });

  it("reads a challenge answer, and leaves one with no recorded option alone", async () => {
    await q("insert into public.challenge_questions values ($1,$2)", [CQ, Q2]);
    await q("insert into public.challenge_attempts(id, user_id, submitted_at) values ($1,$2,now())", [CA, KOFI]);
    await q("insert into public.challenge_responses values ($1,$2,1,false)", [CA, CQ]);
    await q("select quizbox_league.ledger_append($1,'CHALLENGE',$2,(current_date - 140)::timestamptz,'INCORRECT',0,1,$3,null,$4,null,'INDEPENDENT','COMPETITION')", [KOFI, `${CA}:${CQ}`, Q2, TOPIC]);
    await q("select quizbox_league.ledger_append($1,'MOCK',$2,(current_date - 140)::timestamptz,'INCORRECT',0,1,$3,null,$4,null,'INDEPENDENT','CONTROLLED')", [KOFI, "legacy-ref-1", Q2, TOPIC]);
    expect(await remarkPreview()).toMatchObject({ to_change: 1, becoming_correct: 1, cannot_remark: 1 });
  });
});

describe("national subject badges", () => {
  it("stores subject results only once its switch is on", async () => {
    await flag("flags.league_subject_badges_v1", true);
    expect(await compute("store subject results")).toMatchObject({ subject_results: 11 });
    expect(await compute("again")).toMatchObject({ subject_results: 0 });
  });

  it("ranks by score then completion and issues what was previewed, once", async () => {
    await expect(subjectPreview(GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    expect(await call<any[]>(ADMIN, "select public.league_subject_badge_options()")).toMatchObject([{ subject: "Mathematics", level_code: "B7", term: 1 }]);
    const run = await subjectPreview();
    expect(run).toMatchObject({ subject: "Mathematics", cohort: 11, badge: "National Subject Gold Q-Badge" });
    expect(run.rows.slice(0, 2)).toMatchObject([{ rank: 1, name: "Learner1 Mensah" }, { rank: 2 }]);
    expect(JSON.stringify(run)).not.toContain(AMA);
    const issue = (print: string) => call<any>(ADMIN, "select public.league_subject_badge_issue($1,$2,'B7',$3,$4)", [VERSION, CLOSED, MATH, print]);
    await expect(issue("stale")).rejects.toThrow(/LG_BADGE_RUN_CHANGED/);
    expect(await issue(run.fingerprint)).toMatchObject({ issued: 11, already: 0 });
    expect(await issue(run.fingerprint)).toMatchObject({ issued: 0, already: 11 });
    const award = (await q<any>("select exact_rank, eligible_cohort, achievement_category, subject_code, material from quizbox_league.badge_awards where recipient_user_id=$1", [AMA]))[0];
    expect(award).toEqual({ exact_rank: 1, eligible_cohort: 11, achievement_category: "Mathematics", subject_code: "Mathematics", material: "GOLD" });
  });
});

describe("Hall of Fame", () => {
  const hall = (user: string | null = GUARDIAN) => call<any[]>(user, "select public.league_hall_of_fame()");
  beforeAll(() => flag("flags.league_hall_of_fame_v1", true));

  it("lists the top three of finished terms by short name and nothing that identifies them further", async () => {
    const rows = await hall();
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(rows[0]).toMatchObject({ who: "Learner1 M.", badge: "National Subject Gold Q-Badge", category: "Mathematics", cohort: 11, term: 1 });
    for (const secret of [AMA, "Mensah", "School A"]) expect(JSON.stringify(rows)).not.toContain(secret);
  });

  it("shows a minor by initials only with consent, and drops withdrawn badges", async () => {
    await q("update public.student_profiles set is_minor = true where user_id=$1", [AMA]);
    expect((await hall()).map((r) => r.rank)).toEqual([2, 3]);
    await q("insert into public.learner_consent values ($1,'granted')", [AMA]);
    expect((await hall())[0]).toMatchObject({ rank: 1, who: "L. M." });
    await withdrawAwards("recipient_user_id", AMA);
    expect((await hall()).map((r) => r.rank)).toEqual([2, 3]);
    await restoreAwards("recipient_user_id", AMA);
  });
});

describe("special achievements", () => {
  const admin = (user = ADMIN) => call<any[]>(user, "select public.league_special_admin()");
  const rule = async (code: string) => (await admin()).find((r) => r.code === code);
  const decide = (code: string, status: string, threshold: number) => call<any>(ADMIN, "select public.league_special_decide($1,$2,$3,'approved by the owner')", [code, status, threshold]);
  const award = (code: string, expected: number) => call<any>(ADMIN, "select public.league_special_award($1,$2)", [code, expected]);
  const mine = (user: string, learner = AMA) => call<any>(user, "select public.league_special_mine($1)", [learner]);
  beforeAll(async () => { await flag("flags.league_special_awards_v1", true); await flag("flags.league_notices_v2", true); });

  it("ships every rule as a draft that awards nothing", async () => {
    await expect(admin(GUARDIAN)).rejects.toThrow(/LG_NOT_AUTHORISED/);
    const rules = await admin();
    expect(rules.map((r) => r.status)).toEqual(Array(6).fill("DRAFT"));
    await expect(award("PERFECT_SCHOLAR", 5)).rejects.toThrow(/LG_SPECIAL_NOT_APPROVED/);
    expect(await mine(AMA)).toEqual({ earned: [], locked: [] });
  });

  it("awards an approved rule to those who meet it, once, and tells them", async () => {
    await decide("PERFECT_SCHOLAR", "APPROVED", 100);
    expect(await rule("PERFECT_SCHOLAR")).toMatchObject({ waiting: 5, awarded: 0 });
    expect((await mine(AMA)).locked).toMatchObject([{ code: "PERFECT_SCHOLAR" }]);
    await expect(award("PERFECT_SCHOLAR", 4)).rejects.toThrow(/LG_BADGE_RUN_CHANGED/);
    expect(await award("PERFECT_SCHOLAR", 5)).toEqual({ awarded: 5 });
    expect(await award("PERFECT_SCHOLAR", 0)).toEqual({ awarded: 0 });
    expect(await mine(GUARDIAN)).toMatchObject({ earned: [{ label: "Perfect Scholar", term: 1 }], locked: [] });
    expect(await notices(AMA)).toMatchObject([{ title: "A special achievement", link: "/student/trophies" }]);
    for (const other of [STRANGER, UNCONSENTED, KOFI]) await expect(mine(other)).rejects.toThrow(/LG_NOT_AUTHORISED/);
  });

  it("works each rule from badges and stored results", async () => {
    await decide("CURRICULUM_CONQUEROR", "APPROVED", 80);
    expect(await rule("CURRICULUM_CONQUEROR")).toMatchObject({ waiting: 5 });
    await decide("Q_LEGEND", "APPROVED", 1);
    expect(await rule("Q_LEGEND")).toMatchObject({ waiting: 1 });
    expect(await rule("TRIPLE_CROWN")).toMatchObject({ waiting: 0 });
    expect(await rule("TITLE_DEFENDER")).toMatchObject({ waiting: 0 });
    expect(await rule("PHOENIX_SCHOLAR")).toMatchObject({ waiting: 0 });
  });

  it("counts three levels in a term, a title kept, and growth between terms", async () => {
    const who = id(530), next = id(404);
    await q("insert into public.profiles(id, role, status, full_name) values ($1,'user','active','Title Holder')", [who]);
    await q("insert into public.student_profiles(user_id) values ($1)", [who]);
    await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',3,current_date - 99,current_date - 91)", [next, GH]);
    for (const [key, period] of [["CLASS_BRONZE", CLOSED], ["SCHOOL_SILVER", CLOSED], ["REGION_GOLD", CLOSED], ["CLASS_BRONZE", next]] as const) {
      await call(ADMIN, "select public.league_badge_issue($1,$2,1,50,'FINALIZED',$3,$4,'B7','Mastery',$5)", [who, key, `t-${key}-${period}`, GH, period]);
    }
    await q(`insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, baseline_period_id, revision_no, status, value, document, input_fingerprint)
             values ($1,'hash','QGI',$2,$3,$4,$5,1,'OFFICIAL',25,'{}','g')`, [VERSION, GH, who, next, CLOSED]);
    for (const code of ["TRIPLE_CROWN", "TITLE_DEFENDER", "PHOENIX_SCHOLAR"]) {
      await decide(code, "APPROVED", code === "TRIPLE_CROWN" ? 3 : code === "TITLE_DEFENDER" ? 2 : 20);
      expect(await rule(code), code).toMatchObject({ waiting: 1 });
    }
  });
});

describe("certificates", () => {
  const certificate = (user: string, award: string) => call<any>(user, "select public.league_badge_certificate($1)", [award]);
  let awardId = "";
  beforeAll(async () => {
    await flag("flags.league_certificates_v1", true);
    awardId = (await q<any>("select id from quizbox_league.badge_awards where recipient_user_id=$1", [AMA]))[0].id;
  });

  it("gives the facts to the learner and a consented guardian only", async () => {
    expect(await certificate(AMA, awardId)).toMatchObject({ name: "Learner1 Mensah", rank: 1, group_size: 11, category: "Mathematics", market: "Ghana", term: 1, shared: false });
    expect(await certificate(GUARDIAN, awardId)).toMatchObject({ name: "Learner1 Mensah" });
    for (const other of [KOFI, STRANGER, UNCONSENTED, ADMIN]) await expect(certificate(other, awardId)).rejects.toThrow(/LG_BADGE_NOT_FOUND/);
  });

  it("gives none for a withdrawn badge", async () => {
    await withdrawAwards("id", awardId);
    await expect(certificate(AMA, awardId)).rejects.toThrow(/LG_BADGE_NOT_FOUND/);
    await restoreAwards("id", awardId);
  });
});

describe("notices", () => {
  const issue = (learner: string, key: string, rank: number, ref: string) => call<any>(ADMIN, "select public.league_badge_issue($1,$2,$3,50,'FINALIZED',$4,$5,'B7','Mastery',$6)", [learner, key, rank, ref, GH, CLOSED]);
  const titles = async (learner: string) => (await notices(learner)).map((n) => n.title);

  it("tells a learner about a new best ring colour and a higher level, once", async () => {
    const who = id(520);
    await q("insert into public.profiles(id, role, status, full_name) values ($1,'user','active','Ring Learner')", [who]);
    await issue(who, "CLASS_BRONZE", 25, "n-1");
    expect(await titles(who)).toContain("You unlocked yellow");
    await issue(who, "CLASS_BRONZE", 28, "n-2");
    expect((await titles(who)).filter((t) => t === "You unlocked yellow")).toHaveLength(1);
    await issue(who, "SCHOOL_SILVER", 8, "n-3");
    expect(await titles(who)).toEqual(expect.arrayContaining(["You entered the Top 10", "You reached a higher level"]));
  });

  it("stops at five a day, and the learner can turn them off", async () => {
    const who = L(10);
    await call(who, "select public.league_notice_preference_set(false)");
    expect(await call(who, "select public.league_notice_preference()")).toEqual({ enabled: false });
    await issue(who, "CLASS_BRONZE", 1, "off-1");
    expect(await titles(who)).toEqual([]);
    await call(who, "select public.league_notice_preference_set(true)");
    for (let i = 0; i < 8; i++) await q("select quizbox_league.send_notice($1,'TEST',$2,'t','m','/student/insights')", [who, `k${i}`]);
    expect(await titles(who)).toHaveLength(5);
  });

  it("is sent for a first result, a personal best and a closed gap", async () => {
    const who = L(9), later = id(403);
    await q("insert into quizbox_league.academic_periods(id, market_id, academic_year, term, starts_on, ends_on) values ($1,$2,'2025/2026',2,current_date - 90,current_date - 20)", [later, GH]);
    const result = (learner: string, period: string, value: number, n: number) => q(
      `insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, revision_no, status, value, document, input_fingerprint, reason)
       values ($1,'hash','QMI',$2,$3,$4,$5,'OFFICIAL',$6,'{}',$7,$8)`, [VERSION, GH, learner, period, n, value, `fp-${n}`, n > 1 ? "test" : null]);
    await result(who, later, 90, 1);
    expect(await titles(who)).toEqual(["A new personal best"]);
    const fresh = id(512);
    await q("insert into public.profiles(id, role, status, full_name) values ($1,'user','active','New Learner')", [fresh]);
    await result(fresh, later, 60, 1);
    expect(await titles(fresh)).toEqual(["Your first official result"]);
    await q(`insert into quizbox_league.curriculum_remediation_events(version_id, period_id, learner_user_id, node_id, status, threshold_snapshot, evidence_through, accuracy)
             values ($1,$2,$3,$4,'RESOLVED','{}',now(),80)`, [VERSION, CLOSED, fresh, TOPIC]);
    expect((await notices(fresh)).at(-1)).toMatchObject({ title: "You closed a gap", message: expect.stringContaining("Fractions") });
  });

  it("never stops the thing it is about", async () => {
    await db.exec("reset role; alter table public.notifications rename to notifications_away");
    await expect(issue(L(8), "CLASS_BRONZE", 1, "broken-1")).resolves.toMatchObject({ idempotent: false });
    await db.exec("reset role; alter table public.notifications_away rename to notifications");
  });
});

describe("rollback", () => {
  it("removes all five, restores the original counting and runs twice", async () => {
    await flag("flags.league_badge_notices_v1", false);
    const files = ["league_notices", "league_certificates", "league_honours", "league_subject_badges", "league_remark"].map((n) => `supabase/rollback/${n}.sql`);
    for (const f of [...files, ...files]) await db.exec(read(f));
    expect((await q<any>("select count(*)::int n from public.platform_settings where key = any($1)", [FLAGS]))[0].n).toBe(0);
    expect((await q<any>("select to_regprocedure('public.league_remark_apply(uuid,text,text,integer)') r, to_regclass('quizbox_league.answer_corrections') t"))[0]).toEqual({ r: null, t: null });
    expect(await counted(AMA)).toBe(1);
    expect(await compute("after rollback")).not.toHaveProperty("subject_results");
  });
});
