import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { read } from "./interschool-fixture";
import { ADMIN, AMA, base, CHAIN, GH, KOFI } from "./league-chain-fixture";

// Badge notices: the real registry migrations and the new one on isolated PostgreSQL. public.notifications is a STAND-IN with the columns written.
// Nothing here has been run on Preview or Production.
const FIX = "supabase/migrations/20261213010000_league_badge_qualify_fix.sql";
const MIGRATION = "supabase/migrations/20261216010000_league_badge_notices.sql";
const ROLLBACK = "supabase/rollback/league_badge_notices.sql";
const FLAG = "flags.league_badge_notices_v1";

let db: PGlite;
const q = async <T = any>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const issue = async (learner: string, ref: string) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]);
  await db.exec("set role authenticated");
  try { return (await db.query<any>("select public.league_badge_issue($1,'CLASS_BRONZE',2,20,'FINALIZED',$2,$3,'B7','Mastery') as r", [learner, ref, GH])).rows[0].r; } finally { await db.exec("reset role"); }
};
const notices = () => q<any>("select recipient_user_id, title, message, link, type from public.notifications order by created_at, id");
const flag = (key: string, on: boolean) => q("update public.platform_settings set value=$2::jsonb where key=$1", [key, String(on)]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(base);
  await db.exec(`alter table public.profiles add column email text;
    create table public.notifications(id uuid primary key default gen_random_uuid(), recipient_user_id uuid, recipient_profile_id uuid, recipient_email text, recipient_role text not null,
      type text not null, title text not null, message text not null, link text, entity_type text, entity_id uuid, category text not null default 'system', created_at timestamptz not null default clock_timestamp());`);
  for (const f of [...CHAIN, FIX, MIGRATION, MIGRATION]) await db.exec(read(f));
  await q("update public.platform_settings set value='true'::jsonb where key like 'flags.league_%' and key <> $1", [FLAG]);
  await q("insert into public.platform_settings(key, value, scope_type) select 'flags.league_trophy_cabinet_v1','true','global' where not exists (select 1 from public.platform_settings where key='flags.league_trophy_cabinet_v1')");
}, 120_000);
afterAll(async () => { await db.close(); });

describe("badge notices", () => {
  it("ships off: issuing writes no notice", async () => {
    expect((await q<any>("select value from public.platform_settings where key=$1", [FLAG]))[0].value).toBe(false);
    await issue(KOFI, "run-off");
    expect(await notices()).toEqual([]);
  });

  it("tells the learner once, with the group size, and links to the cabinet", async () => {
    await flag(FLAG, true);
    await issue(AMA, "run-1");
    await issue(AMA, "run-1");
    expect(await notices()).toEqual([{ recipient_user_id: AMA, title: "Your first Q-Badge", message: "Bronze Q-Badge: you were ranked 2 of 20. It is in your trophy cabinet.", link: "/student/trophies", type: "league_badge" }]);
    await issue(AMA, "run-2");
    expect((await notices())[1]).toMatchObject({ title: "You earned a Q-Badge" });
  });

  it("sends nothing when the cabinet is off or a badge is revoked", async () => {
    const before = (await notices()).length;
    await flag("flags.league_trophy_cabinet_v1", false);
    const a = await issue(AMA, "run-3");
    await flag("flags.league_trophy_cabinet_v1", true);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [ADMIN]);
    await db.query("select public.league_badge_revoke($1,'issued in error for the test')", [a.id]);
    expect((await notices()).length).toBe(before);
  });

  it("never stops a badge being issued when the notice cannot be written", async () => {
    await db.exec("alter table public.notifications rename to notifications_gone");
    expect(await issue(AMA, "run-4")).toMatchObject({ idempotent: false });
    await db.exec("alter table public.notifications_gone rename to notifications");
  });

  it("rolls back, keeping notices already sent", async () => {
    const kept = (await notices()).length;
    await db.exec(read(ROLLBACK));
    await issue(AMA, "run-5");
    expect((await notices()).length).toBe(kept);
    await db.exec(read(MIGRATION));
  });
});
