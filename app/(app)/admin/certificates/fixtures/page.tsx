import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { CertificateFixture } from "@/components/certificates/CertificateFixture";
import { canViewCertificateFixtures, certificateFixtures, TEMPLATES } from "@/lib/certificates/fixtures";
import tokens from "@/lib/certificates/tokens.json";
import type { MyRoles } from "@/lib/core/roles";
import { hasAuthCookie } from "@/lib/auth/guard";

// Keep the fixture gallery build-independent. The certificate renderer uses these
// variables as design tokens, while system fallbacks avoid a build-time request
// to Google Fonts (which can fail in Vercel's restricted build environment).
const certificateFontVariables = {
  "--qb-cert-title": "Georgia, 'Times New Roman', serif",
  "--qb-cert-body": "Arial, Helvetica, sans-serif",
  "--qb-cert-recipient": "Georgia, 'Times New Roman', serif",
  "--qb-cert-serial": "'Courier New', Courier, monospace",
} as CSSProperties;

export default async function CertificateFixtureGallery() {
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
    client.from("platform_settings").select("value").eq("scope_type", "global").eq("key", "flags.certificate_fixture_gallery").maybeSingle(),
  ]);
  const roles = (identity as MyRoles | null)?.roles;
  if (roleError || settingError || !Array.isArray(roles) || !canViewCertificateFixtures(roles, setting?.value)) notFound();

  return (
    <main style={{ ...certificateFontVariables, margin: "auto", maxWidth: 1250, padding: "2rem 1rem" }}>
      <h1>Certificate design fixtures</h1>
      <p>Fictional samples for layout review. Logo and QR placeholders appear on every sample.</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,25rem),1fr))", gap: "1.25rem" }}>
        {certificateFixtures.map(({ id, template, award, branding }) => (
          <figure className="qb-card" key={id} style={{ margin: 0, minWidth: 0 }}>
            <CertificateFixture template={template} award={award} branding={branding} recipient="Nana Ama Ɛsi Ŋɔ Mensah" />
            <figcaption style={{ marginTop: ".6rem" }}>
              {TEMPLATES[template].name} / {tokens.awards[award].label} / {branding === "sponsored" ? "Sponsored" : "QuizBox only"}
            </figcaption>
          </figure>
        ))}
      </div>
    </main>
  );
}
