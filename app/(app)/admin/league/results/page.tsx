"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { ImpactCard, RunCard } from "@/components/league/ResultsConsole";
import { RemarkSection } from "@/components/league/AdminExtras";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";

// Work out stored results, and withdraw a faulty question. The database does the work, a few learners at a time.
const message = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function AdminLeagueResultsPage() {
  const [runs, setRuns] = useState<league.ResultsRun[]>(), [off, setOff] = useState(false), [loadError, setLoadError] = useState("");
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [question, setQuestion] = useState(""), [impact, setImpact] = useState<league.QuestionImpact>();
  const reload = useCallback(async () => {
    try { setRuns(await league.resultsRuns()); setLoadError(""); }
    catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(message(e)); }
  }, []);
  const act = useAction(reload);
  useEffect(() => { void reload(); }, [reload]);

  const workOut = (run: league.ResultsRun, reason: string) => {
    const key = `${run.version_id}:${run.period_id}`;
    const say = (text: string) => setProgress((all) => ({ ...all, [key]: text }));
    void act.run(async () => {
      let after: string | null = null, learners = 0, changed = 0;
      do {
        const r: league.ResultsBatch = await league.resultsComputeBatch(run.version_id, run.period_id, after, reason);
        learners += r.learners; changed += r.inserted; after = r.next;
        say(`${learners} of ${run.learners} learners done…`);
      } while (after);
      say(`Done: ${learners} learners, ${changed} results stored or changed.`);
    });
  };

  return (
    <>
      <Head title="Results and corrections" lead="Work out the stored results that rankings and badges are built from, and withdraw a faulty question." />
      <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link></p>
      <Notice error={act.error || loadError} done={act.done} />
      {off ? (
        <div className="qb-card" role="status"><strong>This is switched off.</strong> The results console switch, or a switch it needs, is off. <Link className="qb-link" href="/admin/features">Open feature switches</Link></div>
      ) : !runs ? (!loadError && <Loading />) : (
        <>
          {runs.length === 0 && <p className="qb-card" role="status">No term has evidence under an approved scoring policy yet.</p>}
          {runs.map((r) => <RunCard key={`${r.version_id}:${r.period_id}`} run={r} busy={act.busy} progress={progress[`${r.version_id}:${r.period_id}`]} onWorkOut={(reason) => workOut(r, reason)} />)}
          <section className="qb-card">
            <h2>Withdraw a faulty question</h2>
            <div className="qb-field"><label htmlFor="qw-id">Question ID</label><input id="qw-id" value={question} onChange={(e) => { setQuestion(e.target.value.trim()); setImpact(undefined); }} /></div>
            <button type="button" className="qb-btn secondary" disabled={act.busy || !UUID.test(question)} onClick={() => void act.run(async () => setImpact(await league.questionImpact(question)))}>See what it would touch</button>
          </section>
          {impact && <ImpactCard key={`${question}:${impact.to_withdraw}`} impact={impact} busy={act.busy}
            onWithdraw={(reason) => void act.run(async () => { await league.questionWithdraw(question, reason, impact.to_withdraw); setImpact(await league.questionImpact(question)); }, "Withdrawn. Now work the affected terms out again.")} />}
          <RemarkSection />
        </>
      )}
    </>
  );
}
