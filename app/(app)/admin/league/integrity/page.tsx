"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { askReason, Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { ByIdForm, DisputeCard, QueueCounts, QueueTables, TrailTable, type QueueActions } from "@/components/league/IntegrityCards";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";

// Integrity review for QuizBox administrators: review requests, flagged answers and results, holds and the trail of decisions.
// Everything is a database function that checks the person and the switch; nothing here is decided in the browser.
const REASON = "Reason, 10 to 500 characters (kept on the record, administrators only)";

export default function AdminLeagueIntegrityPage() {
  const [queue, setQueue] = useState<league.IntegrityQueue>(), [trail, setTrail] = useState<league.IntegrityTrailEntry[]>([]);
  const [dispute, setDispute] = useState<league.IntegrityDispute>(), [off, setOff] = useState(false), [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    try {
      const [q, t] = await Promise.all([league.integrityQueue(), league.integrityTrail(null, 50)]);
      setQueue(q); setTrail(t); setOff(false); setLoadError("");
    } catch (e) {
      if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(e instanceof Error ? e.message : "That did not work. Please try again.");
    }
  }, []);
  const act = useAction(reload);
  useEffect(() => { void reload(); }, [reload]);

  // A cancelled or empty reason does nothing.
  const withReason = (action: (reason: string) => Promise<unknown>, success: string) => { const reason = askReason(REASON); if (reason) void act.run(() => action(reason), success); };
  const hold = (kind: "LEARNER" | "RESULT" | "BADGE", ref: string) => withReason(async (reason) => {
    await league.placeHold(kind, ref, reason);
    if (dispute) setDispute(await league.integrityDispute(dispute.dispute_id));
  }, "Hold placed.");
  const actions: QueueActions = {
    onEvidence: (id, decision, eligibility) => withReason((reason) => league.setEvidenceStatus(id, decision, decision === "EXCLUDED" ? "INELIGIBLE" : eligibility, reason), decision === "CLEAR" ? "Answer cleared." : "Answer excluded."),
    onResult: (id, decision) => withReason((reason) => league.flagResult(id, decision, reason), "Recorded."),
    onHold: hold,
    onRelease: (id) => withReason((reason) => league.releaseHold(id, reason), "Hold released."),
    onOpen: (id) => void act.run(async () => setDispute(await league.integrityDispute(id))),
  };

  const head = <Head title="Integrity review" lead="Review requests, flagged answers and results, and holds. A flag asks for a person to look; it is not a finding of cheating." />;
  const back = <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link></p>;
  if (off) return <>{head}{back}<div className="qb-card" role="status"><strong>Integrity review is switched off.</strong> <Link className="qb-link" href="/admin/features">Open Features</Link> and turn on “Academic League: integrity and review requests” and the switches it needs. Holds are not enforced while it is off.</div></>;
  if (!queue) return <>{head}{back}<Loading error={loadError} /></>;
  return <>
    {head}{back}
    <Notice error={act.error || loadError} done={act.done} />
    <QueueCounts counts={queue.counts} />
    {dispute ? <DisputeCard key={`${dispute.dispute_id}-${dispute.decisions.length}`} dispute={dispute} busy={act.busy} onHold={hold} onClose={() => setDispute(undefined)}
      onDecide={(outcome, reason, message) => void act.run(async () => { await league.decideDispute(dispute.dispute_id, outcome, reason, message); setDispute(await league.integrityDispute(dispute.dispute_id)); }, "Decision saved.")} /> : null}
    <QueueTables queue={queue} busy={act.busy} actions={actions} />
    <ByIdForm busy={act.busy} onHold={hold} onFlag={(id) => withReason((reason) => league.flagResult(id, "FLAGGED", reason), "Result flagged.")} />
    <TrailTable trail={trail} />
  </>;
}
