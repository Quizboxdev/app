import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import AcademicPassportScreen from "@/components/league/AcademicPassport";

export default function ParentPassportPage() {
  return <main className="qb-page">
    <QbPageHeader title="Academic passport" subtitle="School levels and best badges of a learner who has allowed you to see their progress." actions={<Link className="qb-btn qb-btn-secondary" href="/parent">Back to Learning summary</Link>} />
    <AcademicPassportScreen mode="parent" />
  </main>;
}
