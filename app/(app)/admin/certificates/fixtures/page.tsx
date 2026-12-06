import { Cinzel, Inter, IBM_Plex_Mono, Playfair_Display } from "next/font/google";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CertificateFixture } from "@/components/certificates/CertificateFixture";
import { canViewCertificateFixtures, certificateFixtures, TEMPLATES } from "@/lib/certificates/fixtures";
import tokens from "@/lib/certificates/tokens.json";
import type { MyRoles } from "@/lib/core/roles";
import { hasAuthCookie } from "@/lib/auth/guard";

const title = Cinzel({ weight: "700", subsets: ["latin"], variable: "--qb-cert-title", preload: false });
const body = Inter({ weight: ["400", "700"], subsets: ["latin", "latin-ext"], variable: "--qb-cert-body", preload: false });
const recipient = Playfair_Display({ weight: "600", subsets: ["latin", "latin-ext"], variable: "--qb-cert-recipient", preload: false });
const serial = IBM_Plex_Mono({ weight: "400", subsets: ["latin"], variable: "--qb-cert-serial", preload: false });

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
    <main className={[title.variable, body.variable, recipient.variable, serial.variable].join(" ")} style={{ margin: "auto", maxWidth: 1250, padding: "2rem 1rem" }}>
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
