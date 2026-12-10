"use client";

import { useState } from "react";
import type { QuestionImpact, ResultsRun } from "@/lib/api/league";

// Cards for working results out and withdrawing a faulty question. Every figure and every check comes from the database.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "never");

export function RunCard({ run, busy, progress, onWorkOut }: { run: ResultsRun; busy: boolean; progress?: string; onWorkOut: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  const again = run.learners_with_results > 0;
  return (
    <section className="qb-card">
      <h2>{run.market} · {run.academic_year} term {run.term} · {run.policy} v{run.version_no}</h2>
      <p>{run.learners_with_results} of {run.learners} learners with evidence have results · last worked out {when(run.last_worked_out)}</p>
      {!run.finished && <p className="qb-muted">This term has not finished. Results can change, and no badge can be issued for it yet.</p>}
      {again && <div className="qb-field"><label htmlFor={`rr-${run.version_id}-${run.period_id}`}>Why work it out again (kept with every changed result)</label><input id={`rr-${run.version_id}-${run.period_id}`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></div>}
      <button type="button" className="qb-btn" disabled={busy || (again && reason.trim().length < 3)} onClick={() => onWorkOut(reason.trim())}>{again ? "Work out again" : "Work out results"}</button>
      {progress && <p role="status">{progress}</p>}
    </section>
  );
}

export function ImpactCard({ impact, busy, onWithdraw }: { impact: QuestionImpact; busy: boolean; onWithdraw: (reason: string) => void }) {
  const [reason, setReason] = useState(""), [sure, setSure] = useState(false);
  if (!impact.answers) return <p className="qb-card" role="status">No League evidence refers to this question.</p>;
  if (!impact.to_withdraw) return <p className="qb-card" role="status">All {impact.answers} answers to this question are already withdrawn.</p>;
  return (
    <section className="qb-card">
      <p><strong>{impact.to_withdraw} answers by {impact.learners} learners</strong> would stop counting{impact.terms.length ? `: ${impact.terms.map((t) => `${t.academic_year} term ${t.term} (${t.answers})`).join(", ")}` : ""}.</p>
      <p className="qb-muted">Nobody is credited with a different answer. Afterwards, work those terms out again, then check any badges already issued for them.</p>
      <div className="qb-field"><label htmlFor="qw-reason">What is wrong with the question (at least 10 characters)</label><input id="qw-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
      <label className="qb-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I understand that this cannot be undone from the screens.</label>
      <div className="qb-actions"><button type="button" className="qb-btn" disabled={busy || !sure || reason.trim().length < 10} onClick={() => onWithdraw(reason.trim())}>Withdraw question</button></div>
    </section>
  );
}
