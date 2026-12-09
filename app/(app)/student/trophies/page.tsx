import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import TrophyCabinetScreen from "@/components/league/TrophyCabinet";

export default function StudentTrophiesPage() {
  return <main className="qb-page">
    <QbPageHeader title="My trophy cabinet" subtitle="Every Academic League badge you have earned, kept with the term it came from." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <TrophyCabinetScreen mode="learner" />
  </main>;
}
