import LeagueDesign from "@/components/league/design/LeagueDesign";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import CertificateScreen from "@/components/league/Certificate";

export default function StudentCertificatePage() {
  return <LeagueDesign tone="light" eyebrow="Certificate" always><main className="qb-page">
    <QbPageHeader title="Badge certificate" subtitle="Save it as an image, or print it. The code on it opens the public badge check." />
    <CertificateScreen mode="learner" />
  </main></LeagueDesign>;
}
