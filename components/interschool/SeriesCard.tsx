"use client";

import { useState } from "react";
import Link from "next/link";
import { Row, Table } from "./ui";
import { day, humanStatus, when } from "@/lib/interschool/text";
import { fromInput, toInput } from "@/lib/interschool/wizard";
import type { Series, SeriesUsage } from "@/lib/interschool/types";

// One weekly series: its weeks, the next week to make, and pause or end.
export default function SeriesCard({ series, usage, busy, prizesOn, onCreateWeek, onStatus, onShowUsage, onCopyPrizes }: {
  series: Series; usage?: SeriesUsage; busy: boolean; prizesOn: boolean;
  onCreateWeek: (startsAt: string) => void; onStatus: (status: "ACTIVE" | "PAUSED" | "ENDED") => void; onShowUsage: () => void; onCopyPrizes: (from: string, to: string) => void;
}) {
  const [next, setNext] = useState(toInput(series.next_starts_at));
  const used = new Map(usage?.weeks.map((w) => [w.competition_id, w]));
  return (
    <section className="qb-card">
      <h2>{series.title}</h2>
      <p className="qb-muted">{humanStatus(series.status)} · repeats every {series.cadence_days} day{series.cadence_days === 1 ? "" : "s"}</p>
      <Table head={["Registration opens", "Competition", "Status", ...(usage ? ["Questions", "Used before"] : []), ""]}>{series.weeks.map((w, i) => (
        <tr key={w.competition_id}>
          <td>{when(w.starts_at)}</td>
          <td><Link className="qb-link" href={`/interschool/manage/${w.competition_id}`}>{w.title}</Link></td>
          <td>{humanStatus(w.status)}</td>
          {usage && <><td>{used.get(w.competition_id)?.questions ?? 0}</td><td>{used.get(w.competition_id)?.repeated ?? 0}</td></>}
          <td>{prizesOn && i > 0 && w.status !== "COMPLETED" && w.status !== "CANCELLED" && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => onCopyPrizes(series.weeks[i - 1].competition_id, w.competition_id)}>Copy prizes from {day(series.weeks[i - 1].starts_at)}</button>}</td>
        </tr>))}</Table>
      {usage && <p className="qb-muted qb-small">{usage.fresh_rule_on ? "A rising \"used before\" number means the question bank is running short for this series." : "The rule that stops questions repeating across weeks is switched off, so repeats are not counted."}</p>}
      {series.status === "ACTIVE" && (
        <Row>
          <label className="qb-field">Next week: registration opens (Ghana time)<input type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          <button type="button" className="qb-btn" disabled={busy || !next} onClick={() => { const iso = fromInput(next); if (iso) onCreateWeek(iso); }}>Create next week</button>
        </Row>)}
      <p className="qb-muted qb-small">A new week is a draft. Check its dates, then publish it. A sponsored week needs its own payment and approval.</p>
      <Row>
        <button type="button" className="qb-link-btn" disabled={busy} onClick={onShowUsage}>Show question use</button>
        {series.status === "ACTIVE" && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => onStatus("PAUSED")}>Pause</button>}
        {series.status === "PAUSED" && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => onStatus("ACTIVE")}>Resume</button>}
        {series.status !== "ENDED" && <button type="button" className="qb-link-btn" disabled={busy} onClick={() => { if (window.confirm("End this series? It cannot be restarted. The competitions already made are kept.")) onStatus("ENDED"); }}>End series</button>}
      </Row>
    </section>
  );
}
