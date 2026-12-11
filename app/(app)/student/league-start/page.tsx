import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import OnboardingScreen from "@/components/league/Onboarding";

export default function LeagueStartPage() {
  return <LeagueDesign tone="dark" eyebrow="How the League works"><main className="qb-page">
    <QbPageHeader title="Start in the Academic League" subtitle="Six short steps." actions={<Link className="qb-btn qb-btn-secondary" href="/student/trophies">Back to my trophy cabinet</Link>} />
    <OnboardingScreen />
  </main></LeagueDesign>;
}
