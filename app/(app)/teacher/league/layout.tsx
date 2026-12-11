import type { ReactNode } from "react";
import LeagueDesign from "@/components/league/design/LeagueDesign";

export default function Layout({ children }: { children: ReactNode }) {
  return <LeagueDesign tone="light" eyebrow="Teacher dashboard">{children}</LeagueDesign>;
}
