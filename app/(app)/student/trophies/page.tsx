"use client";

import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import LeagueTrophyCabinet from "@/components/league/LeagueTrophyCabinet";
import { useWorkspaceFlags } from "@/components/WorkspaceProvider";

export default function StudentTrophiesPage() {
  const enabled = useWorkspaceFlags().league_trophy_cabinet_v1;
  return <main className="qb-page">
    <QbPageHeader title="Trophy cabinet" subtitle="Keep your official achievements and championship history in one private place." actions={<Link className="qb-btn qb-btn-secondary" href="/student">Back to Home</Link>} />
    {!enabled
      ? <div className="qb-card" role="status"><strong>The trophy cabinet is switched off.</strong><p className="qb-muted">Awards are kept safely. This view will open when Academic League trophy cabinets are enabled.</p><Link className="qb-link" href="/student">Return to your learning home</Link></div>
      : <LeagueTrophyCabinet />}
import Link from "next/link";
import { QbPageHeader } from "@/components/ui/QbPrimitives";
import TrophyCabinetScreen from "@/components/league/TrophyCabinet";

export default function StudentTrophiesPage() {
  return <main className="qb-page">
    <QbPageHeader title="My trophy cabinet" subtitle="Every Academic League badge you have earned, kept with the term it came from." actions={<Link className="qb-btn qb-btn-secondary" href="/student/results">Back to Progress</Link>} />
    <TrophyCabinetScreen mode="learner" />
  </main>;
}
