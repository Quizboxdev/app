"use client";

import { approvePrize, competitionPrizes, generatePrizes, holdPrize, markPrizePaid, prizeRules, setPrizeRules, verifyPrize, voidPrize } from "@/lib/api/interschool";
import { Loading, Notice, useAction, useLoad } from "@/components/interschool/ui";
import { PrizeRulesForm, WinnersTable } from "@/components/interschool/PrizeViews";
import type { Managed } from "@/lib/interschool/types";

// Prize rules and winners of one competition. This records and controls prizes; it never sends money.
export default function PrizesTab({ c }: { c: Managed }) {
  const rules = useLoad(() => prizeRules(c.id), [c.id]), winners = useLoad(() => competitionPrizes(c.id), [c.id]);
  const act = useAction(async () => { await Promise.all([rules.reload(), winners.reload()]); });
  if (!rules.data || !winners.data) return <Loading error={rules.error || winners.error} />;
  const locked = winners.data.length > 0 ? "Winners have been created, so the prizes can no longer be changed." : c.status === "COMPLETED" || c.status === "CANCELLED" ? "The competition has finished, so the prizes can no longer be changed." : "";
  return (
    <>
      <Notice error={act.error} done={act.done} />
      <PrizeRulesForm key={JSON.stringify(rules.data)} rules={rules.data} locked={locked} busy={act.busy} onSave={(r) => void act.run(() => setPrizeRules(c.id, r), "Prizes saved.")} />
      <div className="qb-card">
        <h2>Winners</h2>
        <p className="qb-muted qb-small">Winners come from the final round of a finished competition. QuizBox does not send money: pay or deliver each prize yourself, then record the reference. A different administrator from the one who verified must approve.</p>
        {c.is_admin && c.status === "COMPLETED" && <p><button type="button" className="qb-btn" disabled={act.busy} onClick={() => void act.run(() => generatePrizes(c.id), "Winners created and told to claim their prizes.")}>Create winners</button></p>}
        {!c.is_admin && c.status === "COMPLETED" && winners.data.length === 0 && <p className="qb-muted">A QuizBox administrator creates the winners.</p>}
        <WinnersTable prizes={winners.data} admin={c.is_admin} busy={act.busy} actions={c.is_admin ? {
          verify: (id, note) => void act.run(() => verifyPrize(id, note), "Verified."),
          approve: (id) => void act.run(() => approvePrize(id), "Approved."),
          paid: (id, reference) => void act.run(() => markPrizePaid(id, reference), "Payment recorded."),
          hold: (id, hold, note) => void act.run(() => holdPrize(id, hold, note), hold ? "Put on hold." : "Hold lifted."),
          cancel: (id, reason) => void act.run(() => voidPrize(id, reason), "Prize cancelled."),
        } : undefined} />
      </div>
    </>
  );
}
