"use client";

import { useCallback, useEffect, useState } from "react";
import { schoolDashboardFor, schoolDashboardPeriods, type DashboardPeriod, type SchoolDashboard } from "@/lib/api/league";
import { useSchool } from "@/components/SchoolProvider";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";

const pct = (value: number | null | undefined) => value == null ? "—" : `${Math.round(value * 10) / 10}%`;
function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="qb-card" style={{ minHeight: 96 }}><span className="qb-muted">{label}</span><strong style={{ display: "block", fontSize: "1.55rem", marginTop: "0.3rem" }}>{value}</strong>{hint ? <small className="qb-muted">{hint}</small> : null}</div>;
}

export default function LeagueSchoolInsightsPanel() {
  const { school, overview } = useSchool();
  const [periods, setPeriods] = useState<DashboardPeriod[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [classId, setClassId] = useState("");
  const [levelCode, setLevelCode] = useState("");
  const [dashboard, setDashboard] = useState<SchoolDashboard | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (period: string, selectedClass = classId, selectedLevel = levelCode) => {
    setBusy(true); setError("");
    try { setDashboard(await schoolDashboardFor(school.id, period, selectedClass || null, selectedLevel || null)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "We could not load school League insights."); }
    finally { setBusy(false); }
  }, [classId, levelCode, school.id]);

  useEffect(() => {
    let alive = true;
    void schoolDashboardPeriods(school.id).then((rows) => {
      if (!alive) return;
      setPeriods(rows);
      const newest = rows[0]; setPeriodId(newest?.id ?? "");
      if (newest) void load(newest.id, "", ""); else setBusy(false);
    }).catch((cause) => { if (alive) { setError(cause instanceof Error ? cause.message : "We could not load League periods."); setBusy(false); } });
    return () => { alive = false; };
  }, [load, school.id]);

  if (busy && !dashboard) return <div className="qb-card" role="status">Loading school League insights…</div>;
  if (error) return <div className="qb-card" role="alert"><strong>We could not load these insights</strong><p>{error}</p><button type="button" className="qb-btn qb-btn-secondary" onClick={() => periodId && void load(periodId)}>Try again</button></div>;
  if (periods.length === 0) return <QbEmptyState title="No League period is ready for this school" description="A verified school enrolment and an academic period are needed before aggregate insights can appear." />;
  if (!dashboard) return null;

  const o = dashboard.overall;
  return <div style={{ display: "grid", gap: "1rem" }}>
    <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Academic period</span><select className="qb-input" value={periodId} onChange={(event) => { setPeriodId(event.target.value); void load(event.target.value); }}>{periods.map((period) => <option key={period.id} value={period.id}>{period.academic_year} · Term {period.term}</option>)}</select></label>
      <label style={{ flex: "1 1 190px" }}><span className="qb-muted">Class</span><select className="qb-input" value={classId} onChange={(event) => { setClassId(event.target.value); void load(periodId, event.target.value, levelCode); }}><option value="">All classes</option>{overview.classes.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label style={{ flex: "1 1 150px" }}><span className="qb-muted">Level</span><select className="qb-input" value={levelCode} onChange={(event) => { setLevelCode(event.target.value); void load(periodId, classId, event.target.value); }}><option value="">All levels</option>{Array.from(new Set(overview.classes.map((entry) => entry.grade).filter((value): value is string => Boolean(value)))).sort().map((code) => <option key={code} value={code}>{code}</option>)}</select></label>
      <QbPill tone="info">Verified enrolments only</QbPill>
    </div>
    <div className="qb-grid qb-grid-4">
      <Stat label="Learners" value={String(o.learner_count)} hint={`${o.learners_with_evidence} with evidence`} />
      <Stat label="Answered" value={String(o.answered)} hint={`${o.active_days} active days`} />
      <Stat label="Accuracy" value={pct(o.accuracy_pct)} hint="Marks-based aggregate" />
      <Stat label="Correct" value={String(o.correct)} hint={`${o.incorrect} incorrect · ${o.unanswered} unanswered`} />
    </div>
    <div className="qb-grid qb-grid-2">
      <section className="qb-card"><h2>By class</h2>{dashboard.by_class.length === 0 ? <QbEmptyState title="No class evidence yet" description="Class rows appear after verified learners submit League evidence." /> : <div className="qb-table-wrap"><table className="qb-table"><thead><tr><th>Class</th><th>Learners</th><th>Answered</th><th>Accuracy</th></tr></thead><tbody>{dashboard.by_class.map((row) => <tr key={`${row.class_id ?? "none"}-${row.class_name}`}><td><strong>{row.class_name}</strong></td><td>{row.learners_with_evidence}</td><td>{row.answered}</td><td>{pct(row.accuracy_pct)}</td></tr>)}</tbody></table></div>}</section>
      <section className="qb-card"><h2>By level</h2>{dashboard.by_level.length === 0 ? <QbEmptyState title="No level evidence yet" description="Level rows appear after verified learners submit League evidence." /> : <div className="qb-table-wrap"><table className="qb-table"><thead><tr><th>Level</th><th>Learners</th><th>Answered</th><th>Accuracy</th></tr></thead><tbody>{dashboard.by_level.map((row) => <tr key={row.level_code}><td><strong>{row.level_code}</strong></td><td>{row.learners_with_evidence}</td><td>{row.answered}</td><td>{pct(row.accuracy_pct)}</td></tr>)}</tbody></table></div>}</section>
    </div>
    <div className="qb-card"><strong>Privacy boundary</strong><p className="qb-muted" style={{ marginBottom: 0 }}>This school view exposes aggregate counts only. Raw answers, learner IDs and public rankings stay private; excluded evidence is omitted.</p></div>
  </div>;
}
