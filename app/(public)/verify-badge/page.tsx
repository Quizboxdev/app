import type { Metadata } from "next";
import BadgeCheckScreen from "@/components/league/BadgeCheck";

export const metadata: Metadata = { title: "Check a Q-Badge", robots: { index: false, follow: false } };

export default function VerifyBadgePage() {
  return <main className="qb-page">
    <h1>Check a Q-Badge</h1>
    <p>Enter the code of a shared QuizBox Academic League badge to see whether it is genuine.</p>
    <BadgeCheckScreen />
  </main>;
}
