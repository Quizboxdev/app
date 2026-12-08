"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { mySchools, schoolDashboardPeriods, teacherClasses, teacherDashboardFor, type DashboardPeriod, type SchoolChoice, type SchoolDashboard, type TeacherClassChoice } from "@/lib/api/league";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";

const pct = (value: number | null | undefined) => value == null ? "—" : `${Math.round(value * 10) / 10}%`;

export default function LeagueTeacherInsightsPanel() {
  const [schools, setSchools] = useState<SchoolChoice[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [classes, setClasses] = useState<TeacherClassChoice[]>([]);
  const [periods, setPeriods] = useState<DashboardPeriod[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [classId, setClassId] = useState("");
  const [dashboard, setDashboard] = useState<SchoolDashboard | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const loadDashboard = useCallback(async (selectedClass: string, period: string) => {
    setBusy(true); setError("");
    try { setDashboard(await teacherDashboardFor(selectedClass, period)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "We could not load teacher League insights."); }
    finally { setBusy(false); }
  }, []);

  const loadSchool = useCallback(async (institution: string) => {
    setBusy(true); setError(""); setDashboard(null); setClasses([]);
    try {
      const [nextClasses, nextPeriods] = await Promise.all([teacherClasses(institution), schoolDashboardPeriods(institution)]);
      setClasses(nextClasses); setPeriods(nextPeriods);
      const nextPeriod = nextPeriods[0]; setPeriodId(nextPeriod?.id ?? ""); setClassId("");
      const nextClass = nextClasses[0]; setClassId(nextClass?.id ?? "");
      if (nextPeriod && nextClass) await loadDashboard(nextClass.id, nextPeriod.id);
      else setBusy(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "We could not load your League schools."); setBusy(false); }
  }, [loadDashboard]);

  useEffect(() => { void mySchools().then((rows) => { setSchools(rows); const first = rows[0]; setSchoolId(first?.id ?? ""); if (first) void loadSchool(first.id); else setBusy(false); }).catch((cause) => { setError(cause instanceof Error ? cause.message : "We could not load your League schools."); setBusy(false); }); }, [loadSchool]);

  const selectedSchool = useMemo(() => schools.find((entry) => entry.id === schoolId), [schoolId, schools]);
  if (busy && !dashboard) return <div className="qb-card" role="status">Loading teacher League insights…</div>;
  if (error) return <div className="qb-card" role="alert"><strong>We could not load these insights</strong><p>{error}</p><button type="button" className="qb-btn qb-btn-secondary" onClick={() => classId && periodId && void loadDashboard(classId, periodId)}>Try again</button></div>;
  if (schools.length === 0) return <QbEmptyState title="No League school is linked" description="Ask your school administrator to add your verified teacher membership." />;
  if (classes.length === 0) return <QbEmptyState title="No assigned League class" description="Your school administrator must assign you to an active class before class insights are available." />;
  if (periods.length === 0) return <QbEmptyState title="No League period is ready" description="Insights appear after a verified school enrolment and academic period are configured." />;
  if (!dashboard) return null;
  const o = dashboard.overall;
  return <div style={{ display: "grid", gap: "1rem" }}>
    <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">School</span><select className="qb-input" value={schoolId} onChange={(event) => { setSchoolId(event.target.value); void loadSchool(event.target.value); }}>{schools.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Academic period</span><select className="qb-input" value={periodId} onChange={(event) => { setPeriodId(event.target.value); void loadDashboard(classId, event.target.value); }}>{periods.map((period) => <option key={period.id} value={period.id}>{period.academic_year} · Term {period.term}</option>)}</select></label>
      <label style={{ flex: "1 1 190px" }}><span className="qb-muted">Assigned class</span><select className="qb-input" value={classId} onChange={(event) => { setClassId(event.target.value); void loadDashboard(event.target.value, periodId); }}>{classes.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <QbPill tone="info">Assigned classes · verified enrolments only</QbPill>
    </div>
    <div className="qb-grid qb-grid-4">
      <Stat label="Learners" value={String(o.learner_count)} hint={`${o.learners_with_evidence} with evidence`} />
      <Stat label="Answered" value={String(o.answered)} hint={`${o.active_days} active days`} />
      <Stat label="Accuracy" value={pct(o.accuracy_pct)} hint="Marks-based aggregate" />
      <Stat label="Correct" value={String(o.correct)} hint={`${o.incorrect} incorrect · ${o.unanswered} unanswered`} />
    </div>
    <section className="qb-card"><h2>Selected class</h2><p className="qb-muted">{selectedSchool?.name ?? "School"} · {classes.find((entry) => entry.id === classId)?.name ?? "Assigned class"} · aggregate League evidence only.</p>{dashboard.by_class.length === 0 ? <QbEmptyState title="No class evidence yet" description="Class evidence appears after verified learners submit League work." /> : <div className="qb-table-wrap"><table className="qb-table"><thead><tr><th>Class</th><th>Learners</th><th>Answered</th><th>Accuracy</th></tr></thead><tbody>{dashboard.by_class.map((row) => <tr key={`${row.class_id ?? "none"}-${row.class_name}`}><td><strong>{row.class_name}</strong></td><td>{row.learners_with_evidence}</td><td>{row.answered}</td><td>{pct(row.accuracy_pct)}</td></tr>)}</tbody></table></div>}</section>
    <div className="qb-card"><strong>Privacy boundary</strong><p className="qb-muted" style={{ marginBottom: 0 }}>This teacher view never exposes learner IDs, raw answers or public rankings. Excluded evidence is omitted.</p></div>
  </div>;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="qb-card" style={{ minHeight: 96 }}><span className="qb-muted">{label}</span><strong style={{ display: "block", fontSize: "1.55rem", marginTop: "0.3rem" }}>{value}</strong>{hint ? <small className="qb-muted">{hint}</small> : null}</div>;
}
