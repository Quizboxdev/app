import { PGlite } from "@electric-sql/pglite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The user guides (migration 20261220010000): the real Help centre migration and every earlier guide migration run first, then this one, on isolated PostgreSQL.
// Checks the staff-only guides (switch and role), that nothing changes for everyone else, that edits by an administrator survive, and that links and pictures resolve.
const read = (p: string) => readFileSync(p, "utf8");
const DIR = "supabase/migrations";
const MIG = `${DIR}/20261220010000_user_guides.sql`;
const ROLLBACK = "supabase/rollback/user_guides.sql";
const BEFORE = readdirSync(DIR).filter((f) => /_(help_seed|help_seats|help_marketplace|help_guides|parent_family_help|family_guides)/.test(f) && f.endsWith(".sql") && f < "20261220").sort();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [SUPPORT, TEACHER] = [1, 2].map(id);

let db: PGlite;
const as = async (user: string | "service" | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user && user !== "service" ? user : ""]);
  await db.exec(user === "service" ? "set role service_role" : user ? "set role authenticated" : "set role anon");
};
const rpc = async (sql: string, params: unknown[] = []) => Object.values((await db.query<Record<string, any>>(sql, params)).rows[0] ?? {})[0] as any;
const rows = async (sql: string) => { await db.exec("reset role"); return (await db.query<Record<string, any>>(sql)).rows; };
const flag = async (on: boolean) => { await db.exec("reset role"); await db.query("update public.platform_settings set value = $1::jsonb where key = 'flags.help_admin_guides'", [JSON.stringify(on)]); };
const slugs = async (audience: string | null = null) => ((await rpc("select public.qb_help_list($1)", [audience])) as { slug: string }[]).map((a) => a.slug).sort();
let listBefore: string[];
let adminSlugs: string[];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
    create table public.profiles(id uuid primary key, role text, status text);
    create table public.platform_settings(key text not null, value jsonb, description text, scope_type text not null default 'global', scope_id uuid, updated_at timestamptz default now());
    create function public.qb_support_is_staff() returns boolean language sql stable security definer as $$ select exists(select 1 from public.profiles where id = auth.uid() and role in ('OWNER','SUPPORT')) $$;
    create schema quizbox_core;
    create function quizbox_core.flag(p_key text) returns boolean language sql stable security definer as $$ select coalesce((select value = 'true'::jsonb from public.platform_settings where key = p_key and scope_type = 'global'), false) $$;
    create function quizbox_core.audit(p_action text, p_entity_type text, p_entity uuid, p_details jsonb default '{}') returns void language sql as $$ select $$;
    insert into public.profiles values ('${SUPPORT}','SUPPORT','active'),('${TEACHER}','TEACHER','active');
  `);
  await db.exec(read(`${DIR}/20261039100000_help_centre.sql`));
  for (const f of BEFORE) await db.exec(read(`${DIR}/${f}`));
  // An administrator has rewritten one guide that this migration would otherwise correct, and one that would otherwise gain a picture.
  await db.exec(`update public.help_articles set body = '# Join a class' || chr(10) || chr(10) || repeat('Our own wording. ', 6), updated_by = '${SUPPORT}' where slug = 'join-a-class';
    update public.help_articles set updated_by = '${SUPPORT}' where slug = 'create-an-assignment';`);
  await as(null); listBefore = await slugs();
  await db.exec("reset role");
  await db.exec(read(MIG));
  adminSlugs = (await rows("select slug from public.help_articles where 'admin' = any (audiences)")).map((r) => r.slug).sort();
}, 60000);
afterAll(async () => { await db.close(); });

describe("user guides", () => {
  it("seeds the switch off and keeps staff guides from everyone while it is off", async () => {
    expect(adminSlugs.length).toBeGreaterThanOrEqual(10);
    expect((await rows("select value from public.platform_settings where key = 'flags.help_admin_guides'"))[0].value).toBe(false);
    for (const who of [null, "service", TEACHER, SUPPORT] as const) {
      await as(who);
      expect((await slugs()).filter((s) => adminSlugs.includes(s))).toEqual([]);
      expect(await slugs("admin")).not.toContain("admin-first-setup");
      expect(await rpc("select public.qb_help_get('admin-first-setup')")).toBeNull();
      expect(((await rpc("select public.qb_help_search('markets curriculum')")) as { slug: string }[]).filter((a) => adminSlugs.includes(a.slug))).toEqual([]);
    }
  });

  it("with the switch on shows them to support staff only", async () => {
    await flag(true);
    for (const who of [null, "service", TEACHER] as const) {
      await as(who);
      expect((await slugs()).filter((s) => adminSlugs.includes(s))).toEqual([]);
      expect(await rpc("select public.qb_help_get('admin-first-setup')")).toBeNull();
    }
    await as(SUPPORT);
    expect((await slugs("admin")).filter((s) => adminSlugs.includes(s))).toEqual(adminSlugs);
    const got = await rpc("select public.qb_help_get('admin-markets-and-curriculum')");
    expect(got.article.title).toBe("Markets and curriculum");
    expect(got.related.every((r: { slug: string }) => adminSlugs.includes(r.slug))).toBe(true);
    expect(((await rpc("select public.qb_help_search('markets curriculum', 'admin')")) as { slug: string }[]).map((a) => a.slug)).toContain("admin-markets-and-curriculum");
    // An ordinary guide never lists a staff guide as related, even for staff.
    const ordinary = await rpc("select public.qb_help_get('practice-session')");
    expect(ordinary.related.filter((r: { slug: string }) => adminSlugs.includes(r.slug))).toEqual([]);
    await flag(false);
  });

  it("only adds to what everyone else could already read", async () => {
    await as(null);
    const now = await slugs();
    expect(listBefore.filter((s) => !now.includes(s))).toEqual([]);
    for (const s of ["help-for-students", "help-for-parents", "help-for-teachers", "help-for-schools", "help-for-sponsors", "create-your-account"]) expect(now).toContain(s);
    // Guides for switched-off features, and the parent view that cannot be completed yet, start as drafts.
    for (const s of ["repeat-assignments", "build-a-mock-exam", "interschool-for-learners", "league-for-learners", "refer-and-earn", "parent-learning-summary"]) expect(now).not.toContain(s);
  });

  it("corrects only guides nobody has edited, and adds each picture once", async () => {
    const body = async (slug: string) => (await rows(`select body from public.help_articles where slug = '${slug}'`))[0].body as string;
    expect(await body("join-a-class")).toContain("Our own wording.");
    expect(await body("create-an-assignment")).not.toContain("/help-images/");
    expect(await body("do-an-assignment")).toContain("**My Classes**");
    const pictured = await body("add-young-learners");
    expect(pictured).toContain("\n\n![The Young learners page](/help-images/teacher-young-learners.webp)\n");
    expect(pictured.match(/\/help-images\//g)).toHaveLength(1);
  });

  it("running it again changes nothing", async () => {
    const snapshot = () => rows("select slug, title, summary, body, state, audiences from public.help_articles order by slug");
    const first = await snapshot();
    await db.exec(read(MIG));
    expect(await snapshot()).toEqual(first);
  });

  it("every link in a published guide opens a published guide its readers can see, and every picture exists", async () => {
    const all = await rows("select slug, state, audiences, body from public.help_articles");
    const by = new Map(all.map((a) => [a.slug, a]));
    const staff = (a: Record<string, any>) => (a.audiences as string[]).includes("admin");
    const broken: string[] = [];
    for (const a of all) {
      for (const m of String(a.body).matchAll(/\(help:([a-z0-9-]+)\)/g)) {
        const to = by.get(m[1]);
        if (!to) broken.push(`${a.slug} -> ${m[1]} (missing)`);
        else if (a.state === "published" && a.slug !== "join-a-class") {
          // Marketplace guides stay drafts until the Marketplace opens; nothing published may depend on them or on any other draft.
          if (to.state !== "published") broken.push(`${a.slug} -> ${m[1]} (draft)`);
          if (staff(to) && !staff(a)) broken.push(`${a.slug} -> ${m[1]} (staff only)`);
        }
      }
      // Picture files can be opened by anyone who knows the address, so a staff-only guide carries none.
      if (staff(a)) expect(String(a.body), a.slug).not.toContain("](/help-images/");
      for (const m of String(a.body).matchAll(/!\[([^\]]*)\]\(([^)]*)\)/g)) {
        expect(m[1].length, `${a.slug}: picture needs a description`).toBeGreaterThan(5);
        expect(existsSync(`public${m[2]}`), `${a.slug}: ${m[2]}`).toBe(true);
      }
    }
    expect(broken).toEqual([]);
  });

  it("has an index for each kind of user that reaches every published guide written for them", async () => {
    const all = await rows("select slug, state, audiences, body from public.help_articles where state = 'published'");
    const links = (slug: string) => [...String(all.find((a) => a.slug === slug)!.body).matchAll(/\(help:([a-z0-9-]+)\)/g)].map((m) => m[1]);
    const index: Record<string, string> = { student: "help-for-students", teacher: "help-for-teachers", school: "help-for-schools", sponsor: "help-for-sponsors", admin: "help-for-administrators" };
    for (const [audience, slug] of Object.entries(index)) {
      // One step through a linked guide counts, so a "getting started" page can lead on to its own details.
      const reached = new Set([slug, ...links(slug)]);
      for (const l of links(slug)) if (all.some((a) => a.slug === l)) links(l).forEach((x) => reached.add(x));
      if (audience === "sponsor") { const p = links("help-for-parents"); reached.add("help-for-parents"); p.forEach((x) => reached.add(x)); }
      const missing = all.filter((a) => a.audiences.includes(audience) && !reached.has(a.slug) && !a.slug.startsWith("help-for-")).map((a) => a.slug);
      expect(missing, `${slug} does not reach`).toEqual([]);
    }
  });

  it("rolls back to the earlier rules and can be applied again", async () => {
    await db.exec("reset role");
    await db.exec(read(ROLLBACK));
    expect(await rows("select 1 from public.help_articles where 'admin' = any (audiences)")).toEqual([]);
    expect(await rows("select 1 from public.platform_settings where key = 'flags.help_admin_guides'")).toEqual([]);
    await expect(db.query("update public.help_articles set audiences = array['admin'] where slug = 'help-for-students'")).rejects.toThrow(/help_articles_audiences_check/);
    await db.exec(read(MIG));
    expect((await rows("select count(*)::int as n from public.help_articles where 'admin' = any (audiences)"))[0].n).toBe(adminSlugs.length);
  });
});
