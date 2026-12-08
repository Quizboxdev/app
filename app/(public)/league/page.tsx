import type { Metadata } from "next";
import PublicLeaderboard from "@/components/league/PublicLeaderboard";
import { SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Academic League leaderboard | QuizBox",
  description: "Approved, consent-filtered Academic League rankings by market and academic level.",
  alternates: { canonical: `${SITE_URL}/league` },
};

export default function LeaguePage() { return <PublicLeaderboard />; }
