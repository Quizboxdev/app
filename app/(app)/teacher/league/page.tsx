import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import LeagueTeacherInsightsPanel from "@/components/league/LeagueTeacherInsightsPanel";

export default function TeacherLeagueInsightsPage() {
  return <main className="qb-page">
    <QbPageHeader title="Academic League insights" subtitle="Review verified school and class aggregates without opening learner-level evidence." actions={<Link className="qb-btn qb-btn-secondary" href="/teacher">Back to Teacher dashboard</Link>} />
    <LeagueTeacherInsightsPanel />
  </main>;
}
