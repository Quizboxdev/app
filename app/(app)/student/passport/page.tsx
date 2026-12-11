import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import AcademicPassportScreen from "@/components/league/AcademicPassport";

export default function StudentPassportPage() {
  return <LeagueDesign tone="light" eyebrow="Academic passport"><main className="qb-page">
    <QbPageHeader title="My academic passport" subtitle="Your school levels over time and the highest Academic League badge you have earned in each area." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <AcademicPassportScreen mode="learner" />
  </main></LeagueDesign>;
}
