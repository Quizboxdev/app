import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Head } from "@/components/interschool/ui";
import { RevokeAward } from "@/components/league/RevokeAward";
import { hasAuthCookie } from "@/lib/auth/guard";
import { isPlatformStaff, type MyRoles } from "@/lib/core/roles";

type Award = { id: string; credential_id: string; recipient_user_id: string; material: string; rank: number; rank_band: string; verification_status: string; eligible_cohort: number; ranking_snapshot_ref: string; award_period_id: string | null; awarded_at: string };

export default async function LeagueBadgeRegistryPage() {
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
    client.from("platform_settings").select("value").eq("scope_type", "global").eq("key", "flags.league_badge_issuance").maybeSingle(),
  ]);
  const roles = (identity as MyRoles | null)?.roles;
  if (roleError || settingError || setting?.value !== true || !Array.isArray(roles) || !isPlatformStaff(roles)) notFound();
  // Revoking from the screen comes with the issuing switch; with it off the registry is read-only, as before.
  const { data: issuing } = await client.from("platform_settings").select("value").eq("scope_type", "global").eq("key", "flags.league_badge_issuing_v1").maybeSingle();
  const canRevoke = issuing?.value === true;
  const { data, error } = await client.rpc("league_badge_awards_read", { p_limit: 100 });
  if (error) notFound();
  const awards = (Array.isArray(data) ? data : []) as Award[];
  return (
    <main style={{ maxWidth: 1200, margin: "auto", padding: "2rem 1rem" }}>
      <Head title="Q-Badge registry review" lead="Administrator-only review of finalized, auditable awards. Live rank changes do not rewrite historical awards." />
      <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link> · <Link className="qb-link" href="/admin/league/badges">Open design fixtures</Link></p>
      <div className="qb-card" role="note" style={{ borderLeft: "4px solid #0E7490" }}><strong>ISSUANCE IS CONTROLLED</strong><p style={{ marginBottom: 0 }}>Only a finalized ranking with a qualifying rank and minimum cohort can create an award. There is no public display, automatic revocation or browser-side eligibility decision in this package.</p></div>
      {awards.length === 0 ? <div className="qb-card" role="status">No registered awards yet. The registry is ready for an owner-approved finalized ranking run.</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(18rem,1fr))", gap: "1rem" }}>
          {awards.map((award) => <article className="qb-card" key={award.id}>
            <h2 style={{ marginTop: 0 }}>{award.material} · Rank {award.rank}</h2>
            <p><strong>{award.credential_id}</strong></p>
            <dl><dt>Status</dt><dd>{award.verification_status}</dd><dt>Rank band</dt><dd>{award.rank_band}</dd><dt>Eligible cohort</dt><dd>{award.eligible_cohort}</dd><dt>Snapshot</dt><dd style={{ overflowWrap: "anywhere" }}>{award.ranking_snapshot_ref}</dd><dt>Awarded</dt><dd>{new Date(award.awarded_at).toLocaleString()}</dd></dl>
            {canRevoke && award.verification_status === "FINALIZED" && <RevokeAward award={award.id} credential={award.credential_id} />}
          </article>)}
        </div>
      )}
    </main>
  );
}
