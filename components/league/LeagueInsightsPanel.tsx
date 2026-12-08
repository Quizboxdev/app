"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { dashboardFor, dashboardPeriods, type DashboardPeriod, type LeagueDashboard } from "@/lib/api/league";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";

const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value : null;
const metric = (source: Record<string, unknown> | undefined, ...keys: string[]) => {
  for (const key of keys) { const value = number(source?.[key]); if (value !== null) return value; }
  return null;
};
const pretty = (value: number | null, suffix = "") => value === null ? "—" : `${Math.round(value * 10) / 10}${suffix}`;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="qb-card" style={{ minHeight: 96 }}><span className="qb-muted">{label}</span><strong style={{ display: "block", fontSize: "1.55rem", marginTop: "0.3rem" }}>{value}</strong>{hint ? <small className="qb-muted">{hint}</small> : null}</div>;
}

export default function LeagueInsightsPanel() {
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [childId, setChildId] = useState("");
  const [periods, setPeriods] = useState<DashboardPeriod[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [dashboard, setDashboard] = useState<LeagueDashboard | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async (learner: string, selectedPeriod?: string) => {
    setBusy(true); setError(""); setDashboard(null);
    try {
      const available = await dashboardPeriods(learner);
      setPeriods(available);
      const chosen = available.find((p) => p.id === selectedPeriod) ?? available[0];
      setPeriodId(chosen?.id ?? "");
      if (chosen) setDashboard(await dashboardFor(learner, chosen.id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "We could not load League insights."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    void listGuardianChildren().then((rows) => {
      if (!alive) return;
      setChildren(rows.filter((child) => child.can_view_progress));
      const first = rows.find((child) => child.can_view_progress);
      setChildId(first?.student_user_id ?? "");
      if (first) void refresh(first.student_user_id);
      else setBusy(false);
    }).catch((cause) => { if (alive) { setError(cause instanceof Error ? cause.message : "We could not load your linked learners."); setBusy(false); } });
    return () => { alive = false; };
  }, [refresh]);

  const selectedChild = useMemo(() => children.find((child) => child.student_user_id === childId), [children, childId]);
  const metrics = dashboard?.metrics?.overall as Record<string, unknown> | undefined;
  const time = dashboard?.time?.overall as Record<string, unknown> | undefined;
  const indexRows = useMemo(() => {
    const values = dashboard?.indices?.indices;
    if (!values || typeof values !== "object" || Array.isArray(values)) return [];
    return Object.entries(values as Record<string, unknown>).map(([code, raw]) => {
      const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      return { code, status: text(row.status) ?? "INSUFFICIENT_EVIDENCE", value: number(row.value) };
    });
  }, [dashboard]);

  if (busy && !dashboard) return <div className="qb-card" role="status">Loading League insights…</div>;
  if (error) return <div className="qb-card" role="alert"><strong>We could not load these insights</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => childId && void refresh(childId, periodId)}>Try again</button></div>;
  if (children.length === 0) return <QbEmptyState title="No linked learner has progress permission" description="Link a learner in Family workspace, then ask them to approve progress viewing." />;
  if (periods.length === 0) return <QbEmptyState title="No League period is ready yet" description="Insights appear after the learner has a League enrolment and an academic period is configured." />;
  if (!dashboard?.ready) return <div className="qb-card"><QbPill tone="warning">Not ready</QbPill><h2 style={{ marginBottom: "0.35rem" }}>League scoring is not ready for this period</h2><p className="qb-muted">{dashboard?.reason === "NO_APPROVED_POLICY" ? "An approved scoring policy is still needed. Your learner’s existing work is safe." : "This period is not available for insights yet."}</p></div>;

  return <div style={{ display: "grid", gap: "1rem" }}>
    <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Learner</span><select className="qb-input" value={childId} onChange={(event) => { const id = event.target.value; setChildId(id); void refresh(id); }}><option value="">Choose a learner</option>{children.map((child) => <option key={child.student_user_id} value={child.student_user_id}>{child.full_name}</option>)}</select></label>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Academic period</span><select className="qb-input" value={periodId} onChange={(event) => { const id = event.target.value; setPeriodId(id); if (childId) { setBusy(true); void dashboardFor(childId, id).then(setDashboard).catch((cause) => setError(cause instanceof Error ? cause.message : "We could not load this period.")).finally(() => setBusy(false)); } }}>{periods.map((period) => <option key={period.id} value={period.id}>{period.academic_year} · Term {period.term}</option>)}</select></label>
      <QbPill tone="info">Authorized progress view</QbPill>
    </div>
    <div className="qb-grid qb-grid-4">
      <Stat label="Accuracy" value={pretty(metric(metrics, "accuracy_pct", "accuracy"), "%")} hint="Counted evidence only" />
      <Stat label="Questions answered" value={pretty(metric(metrics, "answered", "answered_count", "rows"))} />
      <Stat label="Unique questions" value={pretty(metric(metrics, "unique_questions_answered", "unique_questions"))} />
      <Stat label="Active days" value={pretty(metric(metrics, "active_days"))} />
    </div>
    <div className="qb-grid qb-grid-2">
      <section className="qb-card"><h2>League indices</h2><p className="qb-muted">Official values appear only when the policy has enough independent evidence.</p>{indexRows.length === 0 ? <QbEmptyState title="No index evidence yet" description="Keep learning and submit independent attempts during the period." /> : <div style={{ display: "grid", gap: "0.55rem" }}>{indexRows.map((row) => <div key={row.code} style={{ display: "flex", justifyContent: "space-between", gap: "1rem" }}><span>{row.code}</span><span><strong>{row.status === "OFFICIAL" ? pretty(row.value) : "—"}</strong> <QbPill tone={row.status === "OFFICIAL" ? "success" : "neutral"}>{row.status === "OFFICIAL" ? "Official" : "Insufficient evidence"}</QbPill></span></div>)}</div>}</section>
      <section className="qb-card"><h2>Time to finish</h2><p className="qb-muted">Database-measured answer time; it never changes a score.</p><Stat label="Average seconds" value={pretty(metric(time, "mean_seconds", "average_seconds"), "s")} hint={time?.disclosure && typeof time.disclosure === "object" ? "Disclosure included" : undefined} /></section>
    </div>
    <section className="qb-card"><h2>Subject mastery</h2><p className="qb-muted">Mastery is shown with its coverage. A blank value means the policy did not have enough evidence.</p><MasteryRows value={dashboard.mastery} /></section>
    <div className="qb-card"><strong>Progress is private</strong><p className="qb-muted" style={{ marginBottom: 0 }}>This view shows aggregate summaries for {selectedChild?.full_name ?? "the selected learner"}. It does not expose raw answers or public rankings.</p>{dashboard.growth ? <p style={{ marginBottom: 0 }}>Growth comparison: <strong>{text((dashboard.growth as Record<string, unknown>).status) ?? "available"}</strong>.</p> : null}</div>
  </div>;
}

function MasteryRows({ value }: { value: Record<string, unknown> | null | undefined }) {
  const raw = value?.subjects;
  if (!Array.isArray(raw) || raw.length === 0) return <QbEmptyState title="No subject mastery yet" description="Mastery appears after the counted sample covers the subjects in the approved policy." />;
  return <div style={{ display: "grid", gap: "0.55rem" }}>{raw.map((item, index) => { const row = item && typeof item === "object" ? item as Record<string, unknown> : {}; const label = text(row.subject) ?? text(row.title) ?? text(row.subject_name) ?? `Subject ${index + 1}`; const score = number(row.mastery) ?? number(row.value) ?? number(row.accuracy); const status = text(row.status) ?? "INSUFFICIENT_EVIDENCE"; return <div key={`${label}-${index}`} style={{ display: "flex", justifyContent: "space-between", gap: "1rem" }}><span>{label}</span><span><strong>{status === "OFFICIAL" ? pretty(score, "%") : "—"}</strong> <QbPill tone={status === "OFFICIAL" ? "success" : "neutral"}>{status === "OFFICIAL" ? "Official" : "Insufficient evidence"}</QbPill></span></div>; })}</div>;
}
