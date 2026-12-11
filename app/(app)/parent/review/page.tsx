import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import ReviewRequestsScreen from "@/components/league/ReviewRequests";

export default function ParentReviewPage() {
  return <LeagueDesign tone="light" eyebrow="Why this rank · review"><main className="qb-page">
    <QbPageHeader title="Ask for a review" subtitle="Ask QuizBox to look at a result or badge of a learner who has allowed you to see their progress." actions={<Link className="qb-btn qb-btn-secondary" href="/parent">Back to Learning summary</Link>} />
    <ReviewRequestsScreen mode="parent" />
  </main></LeagueDesign>;
}
