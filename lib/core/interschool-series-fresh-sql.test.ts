import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, SCHOOLS, SPONSOR_OK, helpers, makeDb, migration, read, staff, type Db } from "./interschool-fixture";

// Inter-school weekly series, slice 2: no repeated questions across the weeks of a series (isolated PostgreSQL; every inter-school migration applied unchanged).
// The Mathematics pool for one level holds 120 questions (3 difficulties x 40), so a 70 question round makes repeats unavoidable by the second week.
const SERIES = "20261221010000_interschool_series";
const FRESH = "20261222010000_interschool_series_fresh";
const DAY = 86_400_000;
const FLAG = "flags.interschool_series_fresh";
let db: Db;
let t: ReturnType<typeof helpers>;
const err = async (sql: string, params: unknown[], message: RegExp) => { await expect(db.query(sql, params)).rejects.toThrow(message); };
const ms = (v: unknown) => new Date(v as string).getTime();

beforeAll(async () => {
  db = await makeDb(); await db.exec(migration(SERIES)); await db.exec(migration(FRESH)); t = helpers(db);
  await t.on(); await t.setting("flags.interschool_series", true);
}, 60_000);
afterAll(async () => { await db.close(); });

const used = async (competitionId: string): Promise<string[]> => (await t.q<any>(
  "select pq.source_question_id id from quizbox_interschool.paper_questions pq join quizbox_interschool.papers p on p.id=pq.paper_id join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [competitionId])).map((r) => r.id);
const overlap = (a: string[], b: string[]) => a.filter((x) => b.includes(x));
const repeats = async (competitionId: string) => Number((await t.q<any>(
  "select coalesce(sum(p.series_repeats),0) n from quizbox_interschool.papers p join quizbox_interschool.rounds r on r.id=p.round_id join quizbox_interschool.divisions d on d.id=r.division_id where d.competition_id=$1", [competitionId]))[0].n);

// A published template of one round with `count` questions, made into a series with `weeks` published weeks (the template is week one).
const series = async (title: string, count: number, weeks: number) => {
  const c = await t.competition(ADMIN, { publish: true, rounds: (subject) => [t.round(1, subject, { sections: [{ subject_id: subject, count }] })] });
  await t.as(ADMIN);
  const s = await t.rpc<any>("select public.interschool_series_create($1, $2, 7)", [title, c.id]);
  const ids: string[] = [c.id];
  let start = ms(s.next_starts_at);
  for (let i = 1; i < weeks; i++, start += 7 * DAY) {
    const w = await t.rpc<any>("select public.interschool_series_create_instance($1, $2)", [s.id, new Date(start).toISOString()]);
    await t.rpc("select public.interschool_publish($1)", [w.id]);
    ids.push(w.id);
  }
  return { id: s.id as string, ids };
};

describe("switched off", () => {
  it("adds one default-off flag and re-applies cleanly", async () => {
    await t.q("select 1");
    await db.exec(migration(FRESH));
    const flags = await t.q<any>("select value from public.platform_settings where key=$1", [FLAG]);
    expect(flags).toHaveLength(1);
    expect(flags[0].value).toBe(false);
  });
  it("draws papers the old way for a series while the flag is off, so weeks may share questions", async () => {
    await t.setting(FLAG, false);
    const s = await series("Flag off cup", 70, 2);
    const shared = overlap(await used(s.ids[0]), await used(s.ids[1]));
    expect(shared.length).toBeGreaterThanOrEqual(20);          // 70 + 70 from a pool of 120
    expect(await repeats(s.ids[1])).toBe(0);                   // not counted when the rule is off
    expect(new Set(await used(s.ids[1])).size).toBe(70);       // still no question twice inside the week
  });
  it("leaves competitions that are not in a series alone, even with the flag on", async () => {
    await t.setting(FLAG, true);
    const a = await t.competition(ADMIN, { publish: true, rounds: (subject) => [t.round(1, subject, { sections: [{ subject_id: subject, count: 70 }] })] });
    const b = await t.competition(ADMIN, { publish: true, rounds: (subject) => [t.round(1, subject, { sections: [{ subject_id: subject, count: 70 }] })] });
    expect(overlap(await used(a.id), await used(b.id)).length).toBeGreaterThanOrEqual(20);
    expect(await repeats(b.id)).toBe(0);
  });
});

describe("with the flag on", () => {
  it("gives every week of a series its own questions when the bank is big enough", async () => {
    await t.setting(FLAG, true);
    const s = await series("Fresh cup", 11, 4);
    const weeks = await Promise.all(s.ids.map(used));
    weeks.forEach((w) => expect(w).toHaveLength(11));
    for (let i = 0; i < weeks.length; i++) for (let j = i + 1; j < weeks.length; j++) expect(overlap(weeks[i], weeks[j])).toEqual([]);
    for (const id of s.ids) expect(await repeats(id)).toBe(0);
  });
  it("falls back to repeating only what it must when the bank runs short, and says how many", async () => {
    await t.setting(FLAG, true);
    const s = await series("Short bank cup", 70, 2);
    const [w1, w2] = await Promise.all(s.ids.map(used));
    expect(w2).toHaveLength(70);
    expect(new Set(w2).size).toBe(70);
    expect(overlap(w1, w2)).toHaveLength(20);                  // 120 questions, 70 used in week one: 50 unused are taken first
    expect(await repeats(s.ids[1])).toBe(20);
    expect(await repeats(s.ids[0])).toBe(0);
  });
  it("repeats the longest-unused questions first", async () => {
    await t.setting(FLAG, true);
    const s = await series("Oldest first cup", 70, 3);
    const [w1, w2, w3] = await Promise.all(s.ids.map(used));
    const onlyWeekOne = w1.filter((q) => !w2.includes(q));     // 50 questions not seen since week one
    expect(onlyWeekOne).toHaveLength(50);
    expect(w3).toHaveLength(70);
    for (const q of onlyWeekOne) expect(w3).toContain(q);
    expect(await repeats(s.ids[2])).toBe(70);                  // the whole bank had been used by then
  });
  it("still never uses a question twice inside one division", async () => {
    await t.setting(FLAG, true);
    const c = await t.competition(ADMIN, { publish: false, rounds: (subject) => [t.round(1, subject, { sections: [{ subject_id: subject, count: 70 }] }), t.round(2, subject, { sections: [{ subject_id: subject, count: 70 }] })] });
    await t.as(ADMIN);
    await err("select public.interschool_publish($1)", [c.id], /IS_NOT_ENOUGH_QUESTIONS/);
  });
});

describe("the usage report", () => {
  it("lists each week with its question count and how many were repeats", async () => {
    await t.setting(FLAG, true);
    const s = await series("Report cup", 70, 2);
    await t.as(ADMIN);
    const u = await t.rpc<any>("select public.interschool_series_usage($1)", [s.id]);
    expect(u.fresh_rule_on).toBe(true);
    expect(u.weeks.map((w: any) => [Number(w.questions), Number(w.repeated)])).toEqual([[70, 0], [70, 20]]);
  });
  it("is for the owner or an administrator only, and needs the series flag", async () => {
    const c = await t.competition(staff(1), { publish: false, host: SCHOOLS[0], rounds: (subject) => [t.round(1, subject)] });
    await t.as(staff(1));
    const s = await t.rpc<any>("select public.interschool_series_create('School usage cup', $1, 7)", [c.id]);
    await t.rpc("select public.interschool_series_usage($1)", [s.id]);
    for (const who of [staff(2), SPONSOR_OK]) { await t.as(who); await err("select public.interschool_series_usage($1)", [s.id], /IS_NOT_AUTHORISED/); }
    await t.as(ADMIN);
    await t.rpc("select public.interschool_series_usage($1)", [s.id]);
    await t.setting("flags.interschool_series", false);
    await err("select public.interschool_series_usage($1)", [s.id], /QB_FEATURE_DISABLED/);
    await t.setting("flags.interschool_series", true);
    await t.as(null);
    await err("select public.interschool_series_usage($1)", [s.id], /permission denied/);
  });
});

describe("reversal", () => {
  it("puts back the original freeze function and removes only what this migration added", async () => {
    await t.setting(FLAG, true);
    await t.q("select 1");
    await db.exec(read("supabase/rollback/interschool_series_fresh.sql"));
    expect((await t.q<any>("select count(*)::int n from pg_proc where proname = 'interschool_series_usage'"))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from information_schema.columns where table_schema='quizbox_interschool' and table_name='papers' and column_name='series_repeats'"))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key=$1", [FLAG]))[0].n).toBe(0);
    expect((await t.q<any>("select count(*)::int n from pg_proc where proname = 'interschool_series_create'"))[0].n).toBe(1);   // the series themselves stay
    // freezing still works after the rollback
    const c = await t.competition(ADMIN, { publish: true });
    expect(await used(c.id)).toHaveLength(5);
    await db.exec(migration(FRESH));
    expect((await t.q<any>("select count(*)::int n from public.platform_settings where key=$1", [FLAG]))[0].n).toBe(1);
  });
});
