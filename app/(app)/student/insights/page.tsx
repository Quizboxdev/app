import Link from "next/link";
import LeagueDesign from "@/components/league/design/LeagueDesign";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import InsightsScreen from "@/components/league/Insights";

export default function StudentInsightsPage() {
  return <LeagueDesign tone="light" eyebrow="My Academic League" always><main className="qb-page">
    <QbPageHeader title="My learning insights" subtitle="Your mastery, what to work on next, and your Q-Badges." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <InsightsScreen mode="learner" />
  </main></LeagueDesign>;
}
