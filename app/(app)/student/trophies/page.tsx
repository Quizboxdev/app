import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import TrophyCabinetScreen from "@/components/league/TrophyCabinet";
import { BadgeGuideLink } from "@/components/league/BadgeGuide";
import { BadgeSharingLink } from "@/components/league/BadgeSharing";
import { OnboardingLink } from "@/components/league/Onboarding";

export default function StudentTrophiesPage() {
  return <LeagueDesign tone="dark" eyebrow="Trophy cabinet · academic passport · Hall of Fame"><main className="qb-page">
    <QbPageHeader title="My trophy cabinet" subtitle="Every Academic League badge you have earned, kept with the term it came from." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <OnboardingLink />
    <BadgeGuideLink mode="learner" />
    <BadgeSharingLink mode="learner" />
    <TrophyCabinetScreen mode="learner" />
  </main></LeagueDesign>;
}
