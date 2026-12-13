"use client";

import Link from "next/link";
import { claimPrize, myPrizes } from "@/lib/api/interschool";
import { MyPrizeCard } from "@/components/interschool/PrizeViews";
import { Head, Loading, Notice, useAction, useLoad } from "@/components/interschool/ui";
import { useFlagState } from "@/components/interschool/useFlagState";

// The signed-in learner's own prizes. Winners arrive here from their notification.
export default function PrizesPage() {
  const on = useFlagState("interschool_prizes");
  const head = <Head title="My prizes" lead="What you have won in inter-school competitions."><Link className="qb-btn qb-btn-secondary" href="/interschool">Back</Link></Head>;
  if (on === null) return <>{head}<Loading /></>;
  if (!on) return <>{head}<div className="qb-card"><p>Prizes are not switched on.</p></div></>;
  return <>{head}<PrizesBody /></>;
}

function PrizesBody() {
  const list = useLoad(myPrizes);
  const act = useAction(async () => { await list.reload(); });
  if (!list.data) return <Loading error={list.error} />;
  return (
    <>
      <Notice error={act.error} done={act.done} />
      {list.data.length === 0 && <div className="qb-card"><p className="qb-muted">No prizes yet.</p></div>}
      {list.data.map((p) => <MyPrizeCard key={`${p.id}-${p.status}`} prize={p} busy={act.busy} onClaim={(name, phone) => void act.run(() => claimPrize(p.id, name, phone), "Thank you. We will check your details.")} />)}
    </>
  );
}
