import LeagueDesign from "@/components/league/design/LeagueDesign";
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import ReviewRequestsScreen from "@/components/league/ReviewRequests";

export default function StudentReviewPage() {
  return <LeagueDesign tone="light" eyebrow="Why am I ranked here · review"><main className="qb-page">
    <QbPageHeader title="Ask for a review" subtitle="If you think one of your Academic League results or badges is wrong, ask QuizBox to look at it." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <ReviewRequestsScreen mode="learner" />
  </main></LeagueDesign>;
}
