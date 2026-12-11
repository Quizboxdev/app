import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import BadgeGuideScreen from "@/components/league/BadgeGuide";

export default function StudentBadgesGuidePage() {
  return <LeagueDesign tone="dark" eyebrow="How the League works"><main className="qb-page">
    <QbPageHeader title="How Q-Badges work" subtitle="What the Q, the colours and the numbers on an Academic League badge mean." actions={<Link className="qb-btn qb-btn-secondary" href="/student/trophies">Back to my trophy cabinet</Link>} />
    <BadgeGuideScreen />
  </main></LeagueDesign>;
}
