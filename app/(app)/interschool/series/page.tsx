"use client";

import { useState } from "react";
import Link from "next/link";
import { copyPrizeRules, createSeries, createSeriesWeek, manageList, seriesList, seriesUsage, setSeriesStatus } from "@/lib/api/interschool";
import SeriesCard from "@/components/interschool/SeriesCard";
import { Head, Loading, Notice, useAction, useLoad } from "@/components/interschool/ui";
import { useFlagState } from "@/components/interschool/useFlagState";
import type { SeriesUsage } from "@/lib/interschool/types";

// Weekly series: repeat a competition. The database decides who may do what.
export default function SeriesPage() {
  const on = useFlagState("interschool_series");
  const head = <Head title="Weekly series" lead="Repeat one competition week after week."><Link className="qb-btn qb-btn-secondary" href="/interschool/manage">Back</Link></Head>;
  if (on === null) return <>{head}<Loading /></>;
  if (!on) return <>{head}<div className="qb-card"><p>Weekly series are not switched on.</p></div></>;
  return <>{head}<SeriesBody /></>;
}

function SeriesBody() {
  const prizesOn = useFlagState("interschool_prizes") === true;
  const series = useLoad(seriesList), competitions = useLoad(manageList);
  const act = useAction(async () => { await series.reload(); });
  const [title, setTitle] = useState(""), [template, setTemplate] = useState(""), [cadence, setCadence] = useState("7");
  const [usage, setUsage] = useState<Record<string, SeriesUsage>>({});
  if (!series.data || !competitions.data) return <Loading error={series.error || competitions.error} />;
  const taken = new Set(series.data.flatMap((s) => s.weeks.map((w) => w.competition_id)));
  const free = competitions.data.competitions.filter((c) => !taken.has(c.id) && c.status !== "CANCELLED");
  return (
    <>
      <Notice error={act.error} done={act.done} />
      <form className="qb-card" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await createSeries(title.trim(), template, Number(cadence)); setTitle(""); setTemplate(""); }, "Series started."); }}>
        <h2>New series</h2>
        <label className="qb-field">Series name<input value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} maxLength={110} required /></label>
        <label className="qb-field">First week (the template)<select value={template} onChange={(e) => setTemplate(e.target.value)} required><option value="">Choose a competition</option>{free.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
        <label className="qb-field">Days between weeks<input type="number" min={1} max={31} value={cadence} onChange={(e) => setCadence(e.target.value)} required /></label>
        <p className="qb-muted qb-small">The template needs registration and competition dates and at least one round.</p>
        <p><button className="qb-btn" disabled={act.busy || title.trim().length < 3 || !template}>Start series</button></p>
      </form>
      {series.data.length === 0 && <div className="qb-card"><p className="qb-muted">No series yet.</p></div>}
      {series.data.map((s) => (
        <SeriesCard key={`${s.id}-${s.next_starts_at}`} series={s} usage={usage[s.id]} busy={act.busy} prizesOn={prizesOn}
          onCreateWeek={(startsAt) => void act.run(async () => { await createSeriesWeek(s.id, startsAt); }, "The new week was created as a draft.")}
          onStatus={(status) => void act.run(() => setSeriesStatus(s.id, status))}
          onShowUsage={() => void act.run(async () => { const u = await seriesUsage(s.id); setUsage((all) => ({ ...all, [s.id]: u })); })}
          onCopyPrizes={(from, to) => void act.run(() => copyPrizeRules(from, to), "Prizes copied.")} />))}
    </>
  );
}
