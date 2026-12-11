import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import BadgeSharingScreen from "@/components/league/BadgeSharing";

export default function BadgeSharingPage() {
  return <LeagueDesign tone="light" eyebrow="Verification"><main className="qb-page">
    <QbPageHeader title="Share a learner's badges" subtitle="Choose which badges can be checked by someone who has the link. The check never shows a name." actions={<Link className="qb-btn qb-btn-secondary" href="/parent/trophies">Back to trophies</Link>} />
    <BadgeSharingScreen mode="parent" />
  </main></LeagueDesign>;
}
