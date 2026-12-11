"use client";

import LeagueInsightsPanel from "@/components/league/LeagueInsightsPanel";
import InsightsScreen from "@/components/league/Insights";
import { useLeagueDesign } from "@/components/league/design/context";

/** The prototype's parent page when the League design is on; the earlier panel when it is off. */
export default function ParentInsights() {
  return useLeagueDesign() ? <InsightsScreen mode="parent" /> : <LeagueInsightsPanel />;
}
