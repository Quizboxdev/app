import Link from "next/link";
import LeagueDesign from "@/components/league/design/LeagueDesign";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import ParentInsights from "@/components/league/ParentInsights";

export default function ParentLeagueInsightsPage() {
  return <LeagueDesign tone="light" eyebrow="Parent dashboard"><main className="qb-page">
    <QbPageHeader title="Academic League insights" subtitle="See an authorized learner’s period-based progress without exposing raw answers." actions={<Link className="qb-btn qb-btn-secondary" href="/parent">Back to Family workspace</Link>} />
    <ParentInsights />
  </main></LeagueDesign>;
}
