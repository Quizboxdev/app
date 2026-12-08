import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import LeagueInsightsPanel from "@/components/league/LeagueInsightsPanel";

export default function ParentLeagueInsightsPage() {
  return <main className="qb-page">
    <QbPageHeader title="Academic League insights" subtitle="See an authorized learner’s period-based progress without exposing raw answers." actions={<Link className="qb-btn qb-btn-secondary" href="/parent">Back to Family workspace</Link>} />
    <LeagueInsightsPanel />
  </main>;
}
