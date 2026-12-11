import type { Metadata } from "next";
import PublicLeaderboard from "@/components/league/PublicLeaderboard";
import PageIntro from "@/components/public/PageIntro";
import LeagueDesign from "@/components/league/design/LeagueDesign";
import PublicShell from "@/components/public/PublicShell";
import { SITE_URL } from "@/lib/site";

// Not indexed by search engines: a board may name children, and whether it should be findable that way is the owner's decision.
export const metadata: Metadata = {
  title: "Academic League leaderboard | QuizBox",
  description: "Approved Academic League rankings by market and academic level.",
  alternates: { canonical: `${SITE_URL}/league` },
  robots: { index: false, follow: false },
};

export default function LeaguePage() {
  return (
    <PublicShell>
      <LeagueDesign tone="dark" eyebrow="Academic League">
        <PageIntro crumb="Academic League" title="QuizBox Academic League" lead="Published boards are approved snapshots with a fixed method. Scores are never read live from private assessment records." />
        <PublicLeaderboard />
      </LeagueDesign>
    </PublicShell>
  );
}
