import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import TrophyCabinetScreen from "@/components/league/TrophyCabinet";
import { BadgeGuideLink } from "@/components/league/BadgeGuide";

export default function ParentTrophiesPage() {
  return <main className="qb-page">
    <QbPageHeader title="Trophy cabinet" subtitle="The Academic League badges of a learner who has allowed you to see their progress." actions={<Link className="qb-btn qb-btn-secondary" href="/parent">Back to Learning summary</Link>} />
    <BadgeGuideLink mode="parent" />
    <TrophyCabinetScreen mode="parent" />
  </main>;
}
