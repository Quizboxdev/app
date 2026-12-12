import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, SCHOOLS, SPONSOR_OK, helpers, learner, makeDb, migration, read, staff, type Db } from "./interschool-fixture";

// Inter-school weekly series (isolated PostgreSQL; the inter-school migrations and the series migration are applied unchanged).
const SERIES = "20261221010000_interschool_series";
const DAY = 86_400_000;
let db: Db;
let t: ReturnType<typeof helpers>;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const ms = (v: unknown) => new Date(v as string).getTime();

beforeAll(async () => { db = await makeDb(); await db.exec(migration(SERIES)); t = helpers(db); }, 60_000);
afterAll(async () => { await db.close(); });

// A dated template with two rounds in one division, as the given organiser. Left as a draft unless asked.
const template = async (organiser: string, opts: { publish?: boolean; settings?: Record<string, unknown>; host?: string | null } = {}) =>
  t.competition(organiser, { publish: opts.publish ?? false, settings: opts.settings, host: opts.host, rounds: (subject) => [t.round(1, subject), t.round(2, subject, { sections: [{ subject_id: subject, count: 6 }] })] });
const dates = async (competitionId: string) => (await t.q<any>("select registration_opens_at, registration_closes_at, opens_at, ends_at from quizbox_interschool.competitions where id=$1", [competitionId]))[0];
const roundDates = async (competitionId: string) => await t.q<any>("select r.round_no, r.opens_at, r.closes_at, r.question_count from quizbox_interschool.rounds r join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1 order by r.round_no", [competitionId]);

describe("switched off", () => {
  it("does nothing until the owner switches the series flag on, even with inter-school competitions on", async () => {
    await t.on();
    await t.as(ADMIN);
    await err("select public.interschool_series_list()", [], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_series_create('Weekly cup', $1, 7)", [ADMIN], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_series_create_instance($1, now())", [ADMIN], /QB_FEATURE_DISABLED/);
    await err("select public.interschool_series_set_status($1, 'PAUSED')", [ADMIN], /QB_FEATURE_DISABLED/);
  });
  it("re-applies cleanly, adds one default-off flag and gives browsers no table access", async () => {
    await t.q("select 1");
    await db.exec(migration(SERIES));
    const flags = await t.q<any>("select value from public.platform_settings where key='flags.interschool_series'");
    expect(flags).toHaveLength(1);
    expect(flags[0].value).toBe(false);
    await t.setting("flags.interschool_series", true);
    await t.as(ADMIN);
    for (const table of ["series", "series_instances"]) await err(`select * from quizbox_interschool.${table}`, [], /permission denied/);
    await t.as(null);
    await err("select public.interschool_series_list()", [], /permission denied/);
  });
});

describe("a series and its weeks", () => {
  it("starts from a dated template, which is week one, and reports when the next week starts", async () => {
    const c = await template(ADMIN);
    const d = await dates(c.id);
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Weekly Maths Cup', $1, 7)", [c.id]);
    expect(ms(s.next_starts_at) - ms(d.registration_opens_at)).toBe(7 * DAY);
    const list = await t.rpc<any>("select public.interschool_series_list()");
    const mine = list.find((x: any) => x.id === s.id);
    expect(mine.weeks).toHaveLength(1);
    expect(mine.weeks[0].competition_id).toBe(c.id);
    await err("select public.interschool_series_create('Again', $1, 7)", [c.id], /IS_SERIES_TEMPLATE_IN_USE/);
  });
  it("refuses a template that is not ready, a bad cadence and a short title", async () => {
    await t.as(ADMIN);
    const bare = await t.rpc<any>("select public.interschool_create($1)", [JSON.stringify({ title: "Undated cup" })]);
    await err("select public.interschool_series_create('Weekly cup', $1, 7)", [bare.id], /IS_SERIES_TEMPLATE_NOT_READY/);
    const ok = await template(ADMIN);
    await t.as(ADMIN);
    await err("select public.interschool_series_create('Weekly cup', $1, 0)", [ok.id], /IS_SERIES_CADENCE_INVALID/);
    await err("select public.interschool_series_create('Weekly cup', $1, 32)", [ok.id], /IS_SERIES_CADENCE_INVALID/);
    await err("select public.interschool_series_create('ab', $1, 7)", [ok.id], /IS_TITLE_REQUIRED/);
  });
  it("copies the template a week later: same divisions, rounds and questions, every date moved by the same amount, as a draft", async () => {
    const c = await template(ADMIN);
    const base = await dates(c.id);
    const baseRounds = await roundDates(c.id);
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Friday Maths Cup', $1, 7)", [c.id]);
    const w = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at]);
    expect(w).toMatchObject({ ok: true, existing: false, status: "DRAFT" });
    expect(w.id).not.toBe(c.id);
    expect(w.slug).not.toBe(c.slug);
    const moved = await dates(w.id);
    for (const k of ["registration_opens_at", "registration_closes_at", "opens_at", "ends_at"]) expect(ms(moved[k]) - ms(base[k])).toBe(7 * DAY);
    const copy = await roundDates(w.id);
    expect(copy).toHaveLength(2);
    copy.forEach((r: any, i: number) => {
      expect(ms(r.opens_at) - ms(baseRounds[i].opens_at)).toBe(7 * DAY);
      expect(ms(r.closes_at) - ms(baseRounds[i].closes_at)).toBe(7 * DAY);
      expect(r.question_count).toBe(baseRounds[i].question_count);
    });
    const row = (await t.q<any>("select title, status, approved_at, funding_cleared_at, funded_participants, published_at from quizbox_interschool.competitions where id=$1", [w.id]))[0];
    expect(row.title).toMatch(/^Friday Maths Cup - \d{2} \w{3} \d{4}$/);
    expect(row).toMatchObject({ status: "DRAFT", approved_at: null, funding_cleared_at: null, funded_participants: 0, published_at: null });
  });
  it("answers the same week twice with the first copy, so a double click does not make two", async () => {
    const c = await template(ADMIN);
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Double click cup', $1, 7)", [c.id]);
    const first = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at]);
    const second = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at]);
    expect(second).toMatchObject({ existing: true, id: first.id });
    expect((await t.q<any>("select count(*)::int n from quizbox_interschool.series_instances where series_id=$1", [s.id]))[0].n).toBe(2);
    const list = await t.rpc<any>("select public.interschool_series_list()");
    expect(ms(list.find((x: any) => x.id === s.id).next_starts_at)).toBe(ms(s.next_starts_at) + 7 * DAY);
  });
  it("publishes a copy on its own, with a paper frozen for that week and no other week's paper changed", async () => {
    const c = await template(ADMIN, { publish: true });
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Published cup', $1, 7)", [c.id]);
    const w = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at]);
    const before = (await t.q<any>("select count(*)::int n from quizbox_interschool.paper_questions pq join quizbox_interschool.papers p on p.id=pq.paper_id join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [c.id]))[0].n;
    expect((await t.q<any>("select count(*)::int n from quizbox_interschool.papers p join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [w.id]))[0].n).toBe(0);
    await t.as(ADMIN);
    await t.rpc("select public.interschool_publish($1)", [w.id]);
    const frozen = (await t.q<any>("select count(*)::int n from quizbox_interschool.paper_questions pq join quizbox_interschool.papers p on p.id=pq.paper_id join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [w.id]))[0].n;
    expect(frozen).toBe(11);
    expect((await t.q<any>("select count(*)::int n from quizbox_interschool.paper_questions pq join quizbox_interschool.papers p on p.id=pq.paper_id join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [c.id]))[0].n).toBe(before);
  });
  it("makes a sponsored week earn its own approval and funding", async () => {
    const c = await template(SPONSOR_OK, { publish: false });
    await t.as(SPONSOR_OK);
    const s = await t.rpc<any>("select public.interschool_series_create('Bank cup', $1, 7)", [c.id]);
    const w = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at]);
    const row = (await t.q<any>("select funding, approved_at, funding_cleared_at, funded_participants from quizbox_interschool.competitions where id=$1", [w.id]))[0];
    expect(row).toMatchObject({ funding: "SPONSORED", approved_at: null, funding_cleared_at: null, funded_participants: 0 });
    await t.as(SPONSOR_OK);
    await err("select public.interschool_publish($1)", [w.id], /IS_APPROVAL_REQUIRED|IS_FUNDING_REQUIRED/);
  });
});

describe("who may run a series", () => {
  it("keeps one organiser's series away from other people, and lets an administrator manage any", async () => {
    const c = await template(staff(1), { host: SCHOOLS[0] });
    await t.as(staff(1));
    const s = await t.rpc<any>("select public.interschool_series_create('School cup', $1, 7)", [c.id]);
    for (const who of [staff(2), learner(1, 7, 1), SPONSOR_OK]) {
      await t.as(who);
      await err("select public.interschool_series_create_instance($1, now())", [s.id], /IS_NOT_AUTHORISED/);
      await err("select public.interschool_series_set_status($1, 'PAUSED')", [s.id], /IS_NOT_AUTHORISED/);
      expect(((await t.rpc<any>("select public.interschool_series_list()")) as any[]).some((x) => x.id === s.id)).toBe(false);
    }
    await t.as(staff(2));
    await err("select public.interschool_series_create('Stolen cup', $1, 7)", [c.id], /IS_NOT_AUTHORISED/);
    await t.as(ADMIN);
    expect(((await t.rpc<any>("select public.interschool_series_list()")) as any[]).some((x) => x.id === s.id)).toBe(true);
    const w = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, new Date(Date.now() + 30 * DAY).toISOString()]);
    expect(w.ok).toBe(true);
    expect((await t.q<any>("select organiser_kind from quizbox_interschool.competitions where id=$1", [w.id]))[0].organiser_kind).toBe("ADMIN");
  });
  it("stops new weeks when paused, and ends for good", async () => {
    const c = await template(ADMIN);
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Pause cup', $1, 7)", [c.id]);
    await t.rpc("select public.interschool_series_set_status($1, 'PAUSED')", [s.id]);
    await err("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at], /IS_SERIES_NOT_ACTIVE/);
    await t.rpc("select public.interschool_series_set_status($1, 'ACTIVE')", [s.id]);
    expect((await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, s.next_starts_at])).ok).toBe(true);
    await t.rpc("select public.interschool_series_set_status($1, 'ENDED')", [s.id]);
    await err("select public.interschool_series_set_status($1, 'ACTIVE')", [s.id], /IS_INVALID_TRANSITION/);
    await err("select public.interschool_series_set_status($1, 'BOGUS')", [s.id], /IS_INVALID_TRANSITION/);
  });
  it("limits unpublished weeks to eight", async () => {
    const c = await template(ADMIN);
    await t.as(ADMIN);
    const s = await t.rpc<any>("select public.interschool_series_create('Cap cup', $1, 7)", [c.id]);
    const start = ms(s.next_starts_at);
    for (let i = 0; i < 7; i++) await t.rpc("select public.interschool_series_create_instance($1, $2)", [s.id, new Date(start + i * 7 * DAY).toISOString()]);
    await err("select public.interschool_series_create_instance($1, $2)", [s.id, new Date(start + 8 * 7 * DAY).toISOString()], /IS_SERIES_TOO_MANY_DRAFTS/);
  });
});

describe("reversal", () => {
  it("removes only what the series migration added, and leaves the competitions in place", async () => {
    const c = await template(ADMIN);
    await t.as(ADMIN);
    await t.rpc("select public.interschool_series_create('Rollback cup', $1, 7)", [c.id]);
    await t.q("select 1");
    await db.exec(read("supabase/rollback/interschool_series.sql"));
    expect((await t.q<any>("select to_regclass('quizbox_interschool.series') s, to_regclass('quizbox_interschool.series_instances') i"))[0]).toEqual({ s: null, i: null });
    expect((await t.q<any>("select count(*)::int n from pg_proc where proname like 'interschool\\_series%'"))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key='flags.interschool_series'"))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from quizbox_interschool.competitions where id=$1", [c.id]))[0].n).toBe(1);
    await db.exec(migration(SERIES));
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key='flags.interschool_series'"))[0].n).toBe(1);
  });
});

