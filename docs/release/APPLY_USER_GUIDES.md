# User guides (migration 20261220010000)

## What changes
- New guides appear in Help, with a starting page for learners, parents, teachers, school leaders and sponsors. Guides for switched-off features arrive as drafts.
- Ten older guides are rewritten to match the screens and six more gain a picture. A guide an administrator has edited is not touched.
- Guides may now be written for **Administrators**. The three Help read functions are replaced so that such a guide is given only to support staff, and only when `flags.help_admin_guides` (seeded off) is on.

## Order
Merge the pull request first, wait for the site to deploy, then apply. The pictures are site files and the pages must be able to draw them; if the guides are applied first, the picture lines show as plain text until the deploy finishes.

The family guides this set links to must already be published (migration 20261123110000). On a database where they are still drafts, the links from the parent pages to them open "We could not find that guide".

## Apply (Preview first, then Production)
Same method as other migrations: the parts are in `docs/release/sql-parts/20261220010000/`, pasted in order, or
```
C:\Users\USER\dev\fp\apply_one_migration.ps1 -Version 20261220010000 -Name user_guides -Target Preview -CheckSql "select (count(*) = 6)::int from public.help_articles where slug in ('help-for-students','help-for-parents','help-for-teachers','help-for-schools','help-for-sponsors','help-for-administrators')"
```
Then run the fingerprint (`db_fingerprint_B.sql`): row `20261220010000` should read `ok`.

## Check
1. Signed out, open `/help/help-for-teachers`: the page loads and its links open.
2. Signed out, open `/help/help-for-administrators`: it is not found.
3. Open `/help/practice-session`: the picture shows.
4. As support staff, turn on **Administrator guides in Help** in Admin, Feature switches, then open Help inside the app: the administrator guides are listed.
5. As a teacher, the administrator guides are not listed or found by search.

## Back out
Run `supabase/rollback/user_guides.sql`. It removes the switch and the administrator guides and restores the earlier functions. The other new guides and rewrites stay; unpublish any in Admin, Help guides.
