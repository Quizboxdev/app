import Link from "next/link";
import { Head } from "@/components/interschool/ui";
import { SpecialRules } from "@/components/league/AdminExtras";

export default function AdminLeagueAchievementsPage() {
  return <>
    <Head title="Special achievements" lead="Each rule is a draft until you approve it. Nothing is given until you press the button." />
    <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link></p>
    <SpecialRules />
  </>;
}
