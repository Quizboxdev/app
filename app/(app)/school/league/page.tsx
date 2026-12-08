import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import LeagueSchoolInsightsPanel from "@/components/league/LeagueSchoolInsightsPanel";

export default function SchoolLeagueInsightsPage() {
  return <main className="qb-page">
    <QbPageHeader title="Academic League insights" subtitle="Period and class aggregates for verified school enrolments." actions={<Link className="qb-btn qb-btn-secondary" href="/school">Back to School</Link>} />
    <LeagueSchoolInsightsPanel />
  </main>;
}
