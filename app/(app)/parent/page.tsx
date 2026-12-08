"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Calendar, CheckCircle2, Clock, Download, Gift, Sparkles, Target, TrendingUp, Users } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  ICON_SIZES,
  QbEmptyState,
  QbPageHeader,
  QbPill,
  QbSectionTitle,
  type QbPillTone,
} from "@/components/ui/QbPrimitives";
import { useUserContext } from "@/components/WorkspaceProvider";
import {
  decideReward,
  getEligibleSubjectsForLearner,
  getParentLearningIntelligence,
  listGuardianChildren,
  requestGuardianLink,
  upsertLearningGoal,
  type GuardianChild,
} from "@/lib/api/scheduled-assignments";
import {
  computeLearningIntelligence,
  formatMoneyMinor,
  formatShortDate,
  type ComputedLearningIntelligence,
  type LearningIntelligencePayload,
  type Recommendation,
} from "@/lib/scheduled-assignments/metrics";
import {
  DEFAULT_TIMEZONE,
  getPeriodBounds,
  localDateIso,
  type PeriodKey,
} from "@/lib/scheduled-assignments/timezone";
import { userFacingError as errorMessage } from "@/lib/errors";

function csvEscape(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function recommendationTone(kind: Recommendation["kind"]): { label: string; tone: QbPillTone } {
  switch (kind) {
    case "reschedule":
      return { label: "Priority · Catch up", tone: "danger" };
    case "weak_topic":
      return { label: "Focus area", tone: "warning" };
    case "under_practised":
      return { label: "Get started", tone: "info" };
    default:
      return { label: "Challenge", tone: "success" };
  }
}

export default function ParentDashboardPage() {
  const userContext = useUserContext();
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState("");
  const [periodKey, setPeriodKey] = useState<PeriodKey>("this_week");
  const [customStart, setCustomStart] = useState(() => localDateIso(-6, DEFAULT_TIMEZONE));
  const [customEnd, setCustomEnd] = useState(() => localDateIso(0, DEFAULT_TIMEZONE));

  const [rawIntel, setRawIntel] = useState<LearningIntelligencePayload | null>(null);
  const [eligibleSubjects, setEligibleSubjects] = useState<Array<{ subject_code: string; subject_name: string }>>([]);
  const [comparisonByChild, setComparisonByChild] = useState<Record<string, ComputedLearningIntelligence>>({});
  const [loadingComparison, setLoadingComparison] = useState(false);

  const [busy, setBusy] = useState(true);
  const [loadingIntel, setLoadingIntel] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expandedSubject, setExpandedSubject] = useState<string | null>(null);
  const [explainedTile, setExplainedTile] = useState<string | null>(null);
  const [goalMinutes, setGoalMinutes] = useState("20");
  const [savingGoal, setSavingGoal] = useState(false);
  const [linkEmail, setLinkEmail] = useState("");
  const [linking, setLinking] = useState(false);

  const selectedChild = useMemo(
    () => children.find((c) => c.student_user_id === selectedChildId) ?? null,
    [children, selectedChildId]
  );

  const loadIntelligence = useCallback(async (childId: string, key: PeriodKey, tz: string, cStart: string, cEnd: string) => {
    if (!childId) return;
    setLoadingIntel(true);
    setError("");
    try {
      const bounds = getPeriodBounds(key, tz, cStart, cEnd);
      const [intel, eligible] = await Promise.all([
        getParentLearningIntelligence(childId, bounds.start, bounds.end, tz),
        getEligibleSubjectsForLearner(childId).catch(() => ({ subjects: [] })),
      ]);
      setRawIntel(intel);
      setEligibleSubjects(eligible.subjects.map((s) => ({ subject_code: s.subject_code, subject_name: s.subject_name })));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingIntel(false);
    }
  }, []);

  const loadMultiChildComparison = useCallback(async (kids: GuardianChild[], key: PeriodKey, tz: string, cStart: string, cEnd: string) => {
    if (kids.length <= 1) {
      setComparisonByChild({});
      return;
    }
    setLoadingComparison(true);
    try {
      const bounds = getPeriodBounds(key, tz, cStart, cEnd);
      const entries = await Promise.all(
        kids.map(async (kid) => {
          try {
            const [intel, eligible] = await Promise.all([
              getParentLearningIntelligence(kid.student_user_id, bounds.start, bounds.end, tz),
              getEligibleSubjectsForLearner(kid.student_user_id).catch(() => ({ subjects: [] })),
            ]);
            const computed = computeLearningIntelligence(
              intel,
              Date.now(),
              eligible.subjects.map((s) => ({ subject_code: s.subject_code, subject_name: s.subject_name }))
            );
            return [kid.student_user_id, computed] as const;
          } catch {
            return null;
          }
        })
      );
      const map: Record<string, ComputedLearningIntelligence> = {};
      for (const entry of entries) {
        if (entry) map[entry[0]] = entry[1];
      }
      setComparisonByChild(map);
    } finally {
      setLoadingComparison(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve(userContext)
      .then(async (ctx) => {
        const tz = String((ctx.profile as any)?.timezone ?? DEFAULT_TIMEZONE);
        setTimezone(tz);
        const kids = await listGuardianChildren();
        setChildren(kids);
        if (kids.length > 0) {
          setSelectedChildId(kids[0].student_user_id);
        }
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, [userContext]);

  useEffect(() => {
    if (selectedChildId) {
      setRawIntel(null);
      void loadIntelligence(selectedChildId, periodKey, timezone, customStart, customEnd);
    }
  }, [selectedChildId, periodKey, timezone, customStart, customEnd, loadIntelligence]);

  useEffect(() => {
    if (children.length > 1) {
      void loadMultiChildComparison(children, periodKey, timezone, customStart, customEnd);
    }
  }, [children, periodKey, timezone, customStart, customEnd, loadMultiChildComparison]);

  const metrics = useMemo(() => {
    if (!rawIntel) return null;
    return computeLearningIntelligence(rawIntel, Date.now(), eligibleSubjects);
  }, [rawIntel, eligibleSubjects]);

  const todayIso = localDateIso(0, timezone);
  const todayAllocations = useMemo(
    () => (rawIntel?.allocations ?? []).filter((a) => a.local_date === todayIso && a.status !== "cancelled"),
    [rawIntel, todayIso]
  );

  function exportSummaryCsv() {
    if (!metrics || !selectedChild) return;
    const lines = [
      `QuizBox Learning Summary,${csvEscape(`${selectedChild.full_name} (${selectedChild.grade_code})`)}`,
      `Period,${metrics.period.start_date} to ${metrics.period.end_date} (${metrics.timezone})`,
      `Data as of,${metrics.dataAsOf}`,
      `Metric version,${metrics.metricVersion}`,
      "",
      "Metric,Value",
      `Assignments Completed,${metrics.assignments.completedTotal} of ${metrics.assignments.dueToDate}`,
      `On-time Completion Rate,${metrics.assignments.onTimeRatePct !== null ? `${metrics.assignments.onTimeRatePct}%` : "N/A"}`,
      `First-Attempt Average (QuizBox practice),${metrics.performance.firstAttemptAvgPct !== null ? `${metrics.performance.firstAttemptAvgPct}%` : "N/A"}`,
      `Questions Attempted,${metrics.performance.questionsAttempted}`,
      `Active Learning Time,${metrics.habits.activeMinutes !== null ? `${metrics.habits.activeMinutes} min` : "Not measured"}`,
      `Days Studied,${metrics.habits.daysStudied}`,
      `Cash Rewards Earned,${formatMoneyMinor(metrics.rewards.earnedCashMinor, metrics.rewards.currency)}`,
      `Cash Rewards Marked Given,${formatMoneyMinor(metrics.rewards.fulfilledCashMinor, metrics.rewards.currency)}`,
      "",
      "Subject,Score,Questions,Attempts,Status",
      ...metrics.subjects.map(
        (s) => `${csvEscape(s.subjectName)},${s.scorePct !== null ? `${s.scorePct}%` : "N/A"},${s.questionsAttempted},${s.attemptCount},${csvEscape(s.status)}`
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quizbox-summary-${selectedChild.full_name.toLowerCase().replace(/\s+/g, "-")}-${metrics.period.end_date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportAllChildrenCsv() {
    if (children.length === 0) return;
    const bounds = getPeriodBounds(periodKey, timezone, customStart, customEnd);
    const header = "Child,Grade,Period Start,Period End,Assignments Completed,Assignments Due,Completion Rate (%),First-Try Avg (%),Questions Attempted,Active Minutes,Days Studied,Cash Earned";
    const rows = children.map((child) => {
      const m = child.student_user_id === selectedChildId && metrics ? metrics : comparisonByChild[child.student_user_id];
      if (!m) {
        return [child.full_name, child.grade_code, bounds.start, bounds.end, "-", "-", "-", "-", "-", "-", "-", "-"].map(csvEscape).join(",");
      }
      return [
        child.full_name,
        child.grade_code,
        m.period.start_date,
        m.period.end_date,
        m.assignments.completedTotal,
        m.assignments.dueToDate,
        m.assignments.completionRatePct ?? "N/A",
        m.performance.firstAttemptAvgPct ?? "N/A",
        m.performance.questionsAttempted,
        m.habits.activeMinutes ?? "Not measured",
        m.habits.daysStudied,
        formatMoneyMinor(m.rewards.earnedCashMinor, m.rewards.currency),
      ]
        .map(csvEscape)
        .join(",");
    });
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quizbox-family-summary-${bounds.end}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (busy) {
    return (
      <div className="qb-home-grid" aria-busy="true">
        <div className="qb-card qb-skeleton" />
        <div className="qb-card qb-skeleton" />
      </div>
    );
  }

  if (children.length === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <QbPageHeader
          title="Parent learning summary"
          subtitle="Track your child's daily practice, progress and rewards."
          actions={
            <Link href="/parent/schedule" className="qb-btn" style={{ minHeight: 44 }}>
              Schedule learning
            </Link>
          }
        />
        {error && <div className="qb-card qb-error" role="alert">{error}</div>}
        {notice && <div className="qb-card" role="status">{notice}</div>}
        <section className="qb-card">
          <h2>Link your child to get started</h2>
          <p className="qb-muted">Enter your child&apos;s QuizBox email address to request a guardian link.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!linkEmail.trim() || linking) return;
              setLinking(true);
              setError("");
              try {
                await requestGuardianLink(linkEmail.trim(), true, true);
                setNotice("Link request sent. Once verified, your child's dashboard will appear here.");
                setLinkEmail("");
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setLinking(false);
              }
            }}
            className="qb-form"
            style={{ maxWidth: "28rem", marginTop: "1rem" }}
          >
            <div className="qb-field">
              <label htmlFor="p-link-email">Child&apos;s email</label>
              <input id="p-link-email" type="email" style={{ minHeight: 44 }} value={linkEmail} onChange={(e) => setLinkEmail(e.target.value)} required />
            </div>
            <button type="submit" className="qb-btn" style={{ minHeight: 44 }} disabled={linking}>
              {linking ? "Sending…" : "Request guardian link"}
            </button>
          </form>
        </section>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {/* Header */}
      <QbPageHeader
        title={selectedChild ? `${selectedChild.full_name}'s learning` : "Learning summary"}
        subtitle={
          <>
            {selectedChild ? `${selectedChild.grade_code} · ` : ""}
            {metrics ? `${formatShortDate(metrics.period.start_date, timezone)} – ${formatShortDate(metrics.period.end_date, timezone)}` : "Loading…"}
          </>
        }
        actions={
          <>
            <Link
              href={selectedChild ? `/parent/schedule?child=${selectedChild.student_user_id}` : "/parent/schedule"}
              className="qb-btn"
              style={{ minHeight: 44 }}
            >
              <Calendar size={ICON_SIZES.md} aria-hidden="true" /> Schedule learning
            </Link>
            {metrics && (
              <button
                type="button"
                className="qb-btn secondary"
                style={{ minHeight: 44 }}
                aria-label={`Export CSV summary for ${selectedChild?.full_name ?? "selected child"}`}
                onClick={exportSummaryCsv}
              >
                <Download size={ICON_SIZES.md} aria-hidden="true" /> Export summary
              </button>
            )}
            {children.length > 1 && (
              <button
                type="button"
                className="qb-btn ghost"
                style={{ minHeight: 44 }}
                aria-label="Export CSV comparison for all children"
                onClick={exportAllChildrenCsv}
              >
                <Download size={ICON_SIZES.md} aria-hidden="true" /> Export all children
              </button>
            )}
          </>
        }
      />

      {/* Child & Period Selectors */}
      <section className="qb-card" style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "end" }}>
        <div className="qb-field" style={{ minWidth: "14rem", flex: 1 }}>
          <label htmlFor="dash-child">Child</label>
          <select
            id="dash-child"
            style={{ minHeight: 44 }}
            value={selectedChildId}
            onChange={(e) => setSelectedChildId(e.target.value)}
          >
            {children.map((c) => (
              <option key={c.student_user_id} value={c.student_user_id}>
                {c.full_name} ({c.grade_code})
              </option>
            ))}
          </select>
        </div>

        <div className="qb-field" style={{ minWidth: "12rem", flex: 1 }}>
          <label htmlFor="dash-period">Time period</label>
          <select
            id="dash-period"
            style={{ minHeight: 44 }}
            value={periodKey}
            onChange={(e) => setPeriodKey(e.target.value as PeriodKey)}
          >
            <option value="today">Today</option>
            <option value="this_week">This week</option>
            <option value="last_7">Last 7 days</option>
            <option value="this_month">This month</option>
            <option value="custom">Custom dates</option>
          </select>
        </div>

        {periodKey === "custom" && (
          <>
            <div className="qb-field">
              <label htmlFor="dash-start">From</label>
              <input id="dash-start" type="date" style={{ minHeight: 44 }} value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
            </div>
            <div className="qb-field">
              <label htmlFor="dash-end">To</label>
              <input id="dash-end" type="date" style={{ minHeight: 44 }} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
            </div>
          </>
        )}
      </section>

      {/* Multi-Child Family Comparison */}
      {children.length > 1 && (
        <section className="qb-card" aria-label="Multi-child comparison">
          <QbSectionTitle icon={<Users size={ICON_SIZES.lg} aria-hidden="true" />}>
            Family comparison
          </QbSectionTitle>
          {loadingComparison && Object.keys(comparisonByChild).length === 0 ? (
            <p className="qb-muted qb-small">Loading family comparison…</p>
          ) : (
            <div className="qb-comparison-grid">
              {children.map((kid) => {
                const m = comparisonByChild[kid.student_user_id];
                const isSelected = kid.student_user_id === selectedChildId;
                const attentionSubject = m?.subjects.find((s) => s.status === "Needs attention");
                return (
                  <div
                    key={kid.student_user_id}
                    className="qb-card"
                    style={{
                      borderColor: isSelected ? "var(--qb-primary)" : undefined,
                      background: isSelected ? "var(--qb-surface-muted)" : undefined,
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                      <strong>{kid.full_name}</strong>
                      <QbPill tone={isSelected ? "info" : "neutral"}>{kid.grade_code}</QbPill>
                    </div>
                    {m ? (
                      <div className="qb-small" style={{ display: "grid", gap: "0.25rem" }}>
                        <div>
                          Done: <strong>{m.assignments.completedTotal}/{m.assignments.dueToDate}</strong>{" "}
                          {m.assignments.completionRatePct !== null ? `(${m.assignments.completionRatePct}%)` : ""}
                        </div>
                        <div>
                          First-try avg:{" "}
                          <strong>{m.performance.firstAttemptAvgPct !== null ? `${m.performance.firstAttemptAvgPct}%` : "No data"}</strong>
                        </div>
                        <div className="qb-muted">
                          {m.habits.activeMinutes !== null ? `${m.habits.activeMinutes} min` : `${m.habits.daysStudied} days studied`}
                          {attentionSubject ? ` · Focus: ${attentionSubject.subjectName}` : ""}
                        </div>
                      </div>
                    ) : (
                      <div className="qb-muted qb-small">Summary unavailable</div>
                    )}
                    <button
                      type="button"
                      className={`qb-btn ${isSelected ? "" : "ghost"}`}
                      style={{ minHeight: 44, marginTop: "auto" }}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedChildId(kid.student_user_id)}
                    >
                      {isSelected ? "Viewing details" : `View ${kid.full_name.split(" ")[0]}`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {notice && <div className="qb-card" role="status">{notice}</div>}

      {loadingIntel || !metrics ? (
        <div className="qb-home-grid" aria-busy="true">
          <div className="qb-card qb-skeleton" />
          <div className="qb-card qb-skeleton" />
        </div>
      ) : (
        <>
          {/* At a glance */}
          <section aria-label="At a glance">
            <div className="qb-grid cols-4" style={{ gap: "0.75rem" }}>
              {[
                {
                  key: "completed",
                  label: "Assignments done",
                  value: `${metrics.assignments.completedTotal} / ${metrics.assignments.dueToDate}`,
                  sub: metrics.assignments.completionRatePct !== null ? `${metrics.assignments.completionRatePct}% done` : "None due yet",
                  explain: "Completed assignments compared to those due up to now.",
                },
                {
                  key: "score",
                  label: "First-try average",
                  value: metrics.performance.firstAttemptAvgPct !== null ? `${metrics.performance.firstAttemptAvgPct}%` : "No data",
                  sub: `${metrics.performance.questionsAttempted} questions answered`,
                  explain: "QuizBox practice performance across first attempts (not official school grades).",
                },
                {
                  key: "time",
                  label: "Active study time",
                  value: metrics.habits.activeMinutes !== null ? `${metrics.habits.activeMinutes} min` : "Not measured",
                  sub: `${metrics.habits.daysStudied} day${metrics.habits.daysStudied === 1 ? "" : "s"} studied`,
                  explain: "Learning time is estimated from active QuizBox sessions. Older activities may not have time recorded.",
                },
                {
                  key: "rewards",
                  label: "Rewards earned",
                  value: formatMoneyMinor(metrics.rewards.earnedCashMinor, metrics.rewards.currency),
                  sub:
                    metrics.rewards.earnedNoncashCount > 0
                      ? `+ ${metrics.rewards.earnedNoncashCount} gift/privilege`
                      : `${formatMoneyMinor(metrics.rewards.pendingCashMinor, metrics.rewards.currency)} awaiting you`,
                  explain: "Promised cash rewards earned by meeting targets. QuizBox records promises; you mark them as given.",
                },
              ].map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  className="qb-card"
                  aria-expanded={explainedTile === tile.key}
                  style={{ textAlign: "left", cursor: "pointer", minHeight: 44 }}
                  onClick={() => setExplainedTile((cur) => (cur === tile.key ? null : tile.key))}
                >
                  <div className="qb-muted qb-small">{tile.label}</div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 700, margin: "0.25rem 0" }}>{tile.value}</div>
                  <div className="qb-muted qb-small">{tile.sub}</div>
                  {explainedTile === tile.key && (
                    <div className="qb-small" style={{ marginTop: "0.5rem", paddingTop: "0.5rem", borderTop: "1px solid var(--qb-border)" }}>
                      {tile.explain}
                    </div>
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* Today's learning */}
          <section className="qb-card" aria-label="Today's learning">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
              <h2 style={{ margin: 0 }}>Today&apos;s learning ({formatShortDate(todayIso, timezone)})</h2>
              <Link href={`/parent/schedule?child=${selectedChildId}`} className="qb-btn ghost" style={{ minHeight: 44 }}>
                Add for today
              </Link>
            </div>
            {todayAllocations.length === 0 ? (
              <QbEmptyState
                title="Nothing scheduled for today"
                description='Tap "Add for today" to set up quick practice.'
              />
            ) : (
              <div className="qb-list">
                {todayAllocations.map((a) => (
                  <div key={a.allocation_id} className="qb-row">
                    <div className="qb-row-main">
                      <strong>{a.subject_name}</strong>
                      <span>
                        {a.question_count} questions · {a.origin === "school" ? "School" : "Home"}
                        {a.status === "completed" ? ` · Done (${a.first_score_pct ?? 0}%)` : " · Waiting"}
                      </span>
                    </div>
                    <QbPill tone={a.status === "completed" ? "success" : "warning"}>
                      {a.status === "completed" ? "Done" : "To do"}
                    </QbPill>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* What to do next (Recommendations) */}
          {metrics.recommendations.length > 0 && (
            <section className="qb-card" aria-label="What to do next">
              <QbSectionTitle icon={<Sparkles size={ICON_SIZES.lg} aria-hidden="true" />}>
                What to do next
              </QbSectionTitle>
              <div className="qb-list">
                {metrics.recommendations.map((rec) => {
                  const badge = recommendationTone(rec.kind);
                  return (
                    <div key={rec.id} className="qb-row">
                      <div className="qb-row-main">
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                          <strong>{rec.title}</strong>
                          <QbPill tone={badge.tone}>{badge.label}</QbPill>
                        </div>
                        <span>{rec.reason}</span>
                      </div>
                      <Link
                        href={`/parent/schedule?child=${selectedChildId}${rec.subjectCode ? `&subject=${encodeURIComponent(rec.subjectCode)}` : ""}&count=${rec.suggestedCount}`}
                        className="qb-btn secondary"
                        style={{ minHeight: 44 }}
                      >
                        {rec.actionLabel}
                      </Link>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Subject Report (ranked by attention needed) */}
          <section className="qb-card" aria-label="Subject report">
            <h2 style={{ marginTop: 0 }}>Subject report</h2>
            {metrics.subjects.length === 0 ? (
              <QbEmptyState
                title="No subjects practised in this period"
                description="Schedule 10 questions in any subject to get started."
              />
            ) : (
              <div className="qb-list">
                {metrics.subjects.map((s) => {
                  const isOpen = expandedSubject === s.subjectCode;
                  const statusTone: QbPillTone =
                    s.status === "Needs attention"
                      ? "danger"
                      : s.status === "Keep practising"
                      ? "warning"
                      : s.status === "Doing well"
                      ? "success"
                      : "neutral";
                  return (
                    <div key={s.subjectCode} style={{ borderBottom: "1px solid var(--qb-border-light)", paddingBottom: "0.75rem" }}>
                      <div className="qb-row" style={{ borderBottom: "none", paddingBottom: 0 }}>
                        <div className="qb-row-main">
                          <strong>{s.subjectName}</strong>
                          <span>
                            {s.scorePct !== null ? `${s.scorePct}% (${s.awardedMarks}/${s.totalMarks} marks)` : "No attempts yet"} · {s.questionsAttempted} questions
                          </span>
                        </div>
                        <div className="qb-actions">
                          <QbPill tone={statusTone}>{s.status}</QbPill>
                          {s.topics.length > 0 && (
                            <button
                              type="button"
                              className="qb-btn ghost"
                              aria-expanded={isOpen}
                              style={{ minHeight: 44 }}
                              onClick={() => setExpandedSubject(isOpen ? null : s.subjectCode)}
                            >
                              {isOpen ? "Hide topics" : `Topics (${s.topics.length})`}
                            </button>
                          )}
                        </div>
                      </div>
                      {isOpen && (
                        <div style={{ marginTop: "0.5rem", paddingLeft: "1rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                          {s.topics.map((t) => (
                            <div key={t.topicId} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.875rem" }}>
                              <span>{t.topicTitle}</span>
                              <span className="qb-muted">
                                {t.scorePct}% ({t.correct}/{t.total})
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Learning Habits & Academic Growth */}
          <div className="qb-grid cols-2" style={{ gap: "1rem" }}>
            <section className="qb-card" aria-label="Learning habits">
              <QbSectionTitle icon={<Clock size={ICON_SIZES.lg} aria-hidden="true" />}>
                Learning habits
              </QbSectionTitle>
              {metrics.habits.dailyMinutes.length > 0 ? (
                <>
                  <p className="qb-muted qb-small">
                    Studied on {metrics.habits.daysStudied} day{metrics.habits.daysStudied === 1 ? "" : "s"} · Total {metrics.habits.activeMinutes} active minutes.
                  </p>
                  <div style={{ width: "100%", height: 180 }}>
                    <ResponsiveContainer width="100%" height={180}>
                      <BarChart data={metrics.habits.dailyMinutes}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="date" tickFormatter={(d) => String(d).slice(5)} />
                        <YAxis />
                        <Tooltip />
                        <Bar dataKey="minutes" fill="var(--qb-primary, #2563eb)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </>
              ) : (
                <p className="qb-muted">
                  {metrics.performance.questionsAttempted > 0
                    ? "Active study minutes are not available for older activities."
                    : "No study sessions recorded in this period yet."}
                </p>
              )}

              <div style={{ marginTop: "1rem", paddingTop: "0.75rem", borderTop: "1px solid var(--qb-border)", display: "flex", gap: "0.5rem", alignItems: "end", flexWrap: "wrap" }}>
                <div className="qb-field" style={{ flex: 1, minWidth: "8rem" }}>
                  <label htmlFor="goal-mins">Daily study goal (minutes)</label>
                  <input id="goal-mins" type="number" min="5" max="180" style={{ minHeight: 44 }} value={goalMinutes} onChange={(e) => setGoalMinutes(e.target.value)} />
                </div>
                <button
                  type="button"
                  className="qb-btn secondary"
                  style={{ minHeight: 44 }}
                  disabled={savingGoal}
                  onClick={async () => {
                    setSavingGoal(true);
                    try {
                      await upsertLearningGoal({
                        studentUserId: selectedChildId,
                        goalType: "daily_minutes",
                        targetValue: Math.max(5, Number(goalMinutes) || 20),
                        timezone,
                      });
                      setNotice("Daily study goal saved.");
                      await loadIntelligence(selectedChildId, periodKey, timezone, customStart, customEnd);
                    } catch (e) {
                      setError(errorMessage(e));
                    } finally {
                      setSavingGoal(false);
                    }
                  }}
                >
                  <Target size={ICON_SIZES.md} aria-hidden="true" /> Save goal
                </button>
              </div>
            </section>

            <section className="qb-card" aria-label="Academic growth">
              <QbSectionTitle icon={<TrendingUp size={ICON_SIZES.lg} aria-hidden="true" />}>
                Academic growth
              </QbSectionTitle>
              <p className="qb-muted qb-small">
                First-attempt scores compared with the previous period ({formatShortDate(metrics.period.prev_start_date, timezone)} – {formatShortDate(metrics.period.prev_end_date, timezone)}).
              </p>
              {metrics.performance.improvementPts !== null ? (
                <div style={{ fontSize: "1.25rem", fontWeight: 700, margin: "0.5rem 0" }}>
                  {metrics.performance.improvementPts >= 0 ? "+" : ""}
                  {metrics.performance.improvementPts} percentage points
                </div>
              ) : (
                <p className="qb-muted">
                  Not enough comparable attempts in both periods yet to show a trend.
                </p>
              )}
              <div className="qb-small qb-muted">
                Correct: {metrics.performance.correctCount} · Incorrect: {metrics.performance.incorrectCount} · Skipped: {metrics.performance.skippedCount}
              </div>
              {metrics.performance.lastStudiedAt && (
                <div className="qb-small qb-muted" style={{ marginTop: "0.5rem" }}>
                  Last studied: {formatShortDate(metrics.performance.lastStudiedAt, timezone)}
                </div>
              )}
            </section>
          </div>

          {/* Rewards Ledger & Fulfilment */}
          <section className="qb-card" aria-label="Rewards">
            <QbSectionTitle icon={<Gift size={ICON_SIZES.lg} aria-hidden="true" />}>
              Rewards
            </QbSectionTitle>
            <div className="qb-grid cols-3" style={{ gap: "0.75rem", marginBottom: "1rem" }}>
              <div className="qb-card">
                <div className="qb-muted qb-small">Cash promised (this period)</div>
                <strong>{formatMoneyMinor(metrics.rewards.promisedCashMinor, metrics.rewards.currency)}</strong>
              </div>
              <div className="qb-card">
                <div className="qb-muted qb-small">Cash awaiting delivery</div>
                <strong>{formatMoneyMinor(metrics.rewards.pendingCashMinor, metrics.rewards.currency)}</strong>
              </div>
              <div className="qb-card">
                <div className="qb-muted qb-small">Cash marked as given</div>
                <strong>{formatMoneyMinor(metrics.rewards.fulfilledCashMinor, metrics.rewards.currency)}</strong>
              </div>
            </div>

            {(rawIntel?.rewards?.ledger ?? []).length === 0 ? (
              <QbEmptyState
                title="No earned rewards yet"
                description="When your child meets a target on a rewarded assignment, it will appear here for you to mark as given."
              />
            ) : (
              <div className="qb-list">
                {rawIntel!.rewards.ledger.map((rl) => (
                  <div key={rl.ledger_id} className="qb-row">
                    <div className="qb-row-main">
                      <strong>
                        {rl.subject_name} ·{" "}
                        {rl.reward_type === "cash"
                          ? formatMoneyMinor(rl.amount_minor, rl.currency_code)
                          : rl.noncash_label ?? "Reward"}
                      </strong>
                      <span>
                        Earned {formatShortDate(rl.earned_at, timezone)} · Status:{" "}
                        {rl.status === "fulfilled" ? "Marked as given" : rl.status === "earned" ? "Ready to give" : rl.status}
                      </span>
                    </div>
                    {(rl.status === "earned" || rl.status === "approved") && (
                      <button
                        type="button"
                        className="qb-btn"
                        style={{ minHeight: 44 }}
                        onClick={async () => {
                          await decideReward(rl.ledger_id, "approve_and_fulfil");
                          setNotice("Reward marked as given.");
                          await loadIntelligence(selectedChildId, periodKey, timezone, customStart, customEnd);
                        }}
                      >
                        <CheckCircle2 size={ICON_SIZES.md} aria-hidden="true" /> Mark as given
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <footer className="qb-muted qb-small" style={{ textAlign: "right" }}>
            Data as of {new Date(metrics.dataAsOf).toLocaleString()} · Metric version {metrics.metricVersion}
          </footer>
        </>
      )}
    </div>
  );
}
