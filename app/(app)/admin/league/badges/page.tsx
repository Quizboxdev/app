import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Head } from "@/components/interschool/ui";
import { QBadge } from "@/components/league/QBadge";
import { badgeFixtureCatalog } from "@/lib/league/badges";
import { hasAuthCookie } from "@/lib/auth/guard";
import { isPlatformStaff, type MyRoles } from "@/lib/core/roles";

export default async function LeagueBadgeDesignFixtures() {
  const jar = await cookies();
  const all = jar.getAll();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || !hasAuthCookie(all.map((cookie) => cookie.name))) notFound();

  const client = createServerClient(url, key, { cookies: { getAll: () => all, setAll: () => {} } });
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user) notFound();
  const [{ data: identity, error: roleError }, { data: setting, error: settingError }] = await Promise.all([
    client.rpc("qb_my_roles"),
    client.from("platform_settings").select("value").eq("scope_type", "global").eq("key", "flags.league_badge_design_v1").maybeSingle(),
  ]);
  const roles = (identity as MyRoles | null)?.roles;
  if (roleError || settingError || setting?.value !== true || !Array.isArray(roles) || !isPlatformStaff(roles)) notFound();

  return (
    <main style={{ maxWidth: 1280, margin: "auto", padding: "2rem 1rem" }}>
      <Head title="Q-Badge design fixtures" lead="Marked design previews for administrator review. No badge is issued, stored or shown publicly." />
      <div className="qb-card" style={{ borderLeft: "4px solid #A16207", marginBottom: "1rem" }} role="note">
        <strong>DESIGN PREVIEW — NOT AN AWARD</strong>
        <p style={{ marginBottom: 0 }}>These deterministic placeholders cover the material, rank-colour and championship-star combinations requested for Phase 06. They are not connected to a learner, result or certificate.</p>
      </div>
      <section aria-labelledby="neutral-title" style={{ display: "grid", gap: "1rem", marginBottom: "1.5rem" }}>
        <h2 id="neutral-title">Neutral states</h2>
        <div style={{ display: "flex", gap: "2rem", flexWrap: "wrap" }}>
          <QBadge material="BRONZE" rank={null} size={96} label="Unranked / locked" />
          <QBadge material="SILVER" rank={41} size={96} label="Contender / rank 41" />
        </div>
      </section>
      <section aria-labelledby="catalog-title" style={{ display: "grid", gap: "1rem", marginBottom: "1.5rem" }}>
        <h2 id="catalog-title">16 material and colour combinations</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(12rem,1fr))", gap: "1rem" }}>
          {badgeFixtureCatalog.map((fixture) => (
            <figure className="qb-card" key={fixture.id} style={{ margin: 0, display: "grid", justifyItems: "center", gap: ".5rem" }}>
              <QBadge material={fixture.material} rank={fixture.rank} size={96} label={`${fixture.material} / rank ${fixture.rank}`} />
              <figcaption className="qb-small qb-muted" style={{ textAlign: "center" }}>{fixture.colourCount} rank colour{fixture.colourCount === 1 ? "" : "s"} · {fixture.state}</figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section aria-labelledby="championship-title" style={{ display: "grid", gap: "1rem", marginBottom: "1.5rem" }}>
        <h2 id="championship-title">Elite 10 and championship stars</h2>
        <div style={{ display: "flex", gap: "2rem", flexWrap: "wrap" }}>
          {[10, 3, 2, 1].map((rank) => <QBadge key={rank} material="DIAMOND" rank={rank} size={96} label={`National overall / rank ${rank}`} />)}
        </div>
      </section>
      <section aria-labelledby="theme-title" style={{ display: "grid", gap: "1rem" }}>
        <h2 id="theme-title">Light and dark treatment</h2>
        <div style={{ display: "flex", gap: "2rem", flexWrap: "wrap", background: "#0F172A", padding: "1.25rem", borderRadius: 12 }}>
          {(["light", "dark"] as const).map((theme) => <QBadge key={theme} material="GOLD" rank={10} size={96} theme={theme} reducedMotion label={`${theme} theme / reduced motion safe`} />)}
        </div>
      </section>
    </main>
  );
}
