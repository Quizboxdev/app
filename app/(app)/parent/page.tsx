"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Calendar, CheckCircle2, Clock, Download, Gift, Sparkles, Target, TrendingUp } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { bootstrapUser } from "@/lib/auth";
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
  type LearningIntelligencePayload,
} from "@/lib/scheduled-assignments/metrics";
import { userFacingError as errorMessage } from "@/lib/errors";

type PeriodKey = "today" | "this_week" | "last_7" | "this_month" | "custom";

function dateIso(offsetDays = 0, timezone = "Africa/Accra"): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
}

function periodBounds(key: PeriodKey, timezone: string, customStart: string, customEnd: string) {
  const today = dateIso(0, timezone);
  if (key === "today") return { start: today, end: today };
  if (key === "last_7") return { start: dateIso(-6, timezone), end: today };
  if (key === "this_month") return { start: `${today.slice(0, 8)}01`, end: today };
  if (key === "custom") return { start: customStart || today, end: customEnd || today };
  // this_week (Monday to Sunday)
  const d = new Date(`${today}T12:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const mon = new Date(d.getTime() - (dow - 1) * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  return { start: mon.toISOString().slice(0, 10), end: sun.toISOString().slice(0, 10) };
}

export default function ParentDashboardPage() {
  const [timezone, setTimezone] = useState("Africa/Accra");
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState("");
  const [periodKey, setPeriodKey] = useState<PeriodKey>("this_week");
  const [customStart, setCustomStart] = useState(() => dateIso(-6, "Africa/Accra"));
  const [customEnd, setCustomEnd] = useState(() => dateIso(0, "Africa/Accra"));

  const [rawIntel, setRawIntel] = useState<LearningIntelligencePayload | null>(null);
  const [eligibleSubjects, setEligibleSubjects] = useState<Array<{ subject_code: string; subject_name: string }>>([]);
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
      const bounds = periodBounds(key, tz, cStart, cEnd);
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

  useEffect(() => {
    bootstrapUser()
      .then(async (ctx) => {
        const tz = String((ctx.profile as any)?.timezone ?? "Africa/Accra");
        setTimezone(tz);
        const kids = await listGuardianChildren();
        setChildren(kids);
        if (kids.length > 0) {
          setSelectedChildId(kids[0].student_user_id);
        }
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (selectedChildId) {
      setRawIntel(null);
      void loadIntelligence(selectedChildId, periodKey, timezone, customStart, customEnd);
    }
  }, [selectedChildId, periodKey, timezone, customStart, customEnd, loadIntelligence]);

  const metrics = useMemo(() => {
    if (!rawIntel) return null;
    return computeLearningIntelligence(rawIntel, Date.now(), eligibleSubjects);
  }, [rawIntel, eligibleSubjects]);

  const todayIso = dateIso(0, timezone);
  const todayAllocations = useMemo(
    () => (rawIntel?.allocations ?? []).filter((a) => a.local_date === todayIso && a.status !== "cancelled"),
    [rawIntel, todayIso]
  );

  function exportSummaryCsv() {
    if (!metrics || !selectedChild) return;
    const lines = [
      `QuizBox Learning Summary,${selectedChild.full_name} (${selectedChild.grade_code})`,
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
        (s) => `${s.subjectName},${s.scorePct !== null ? `${s.scorePct}%` : "N/A"},${s.questionsAttempted},${s.attemptCount},${s.status}`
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
        <div className="qb-page-head">
          <div>
            <h1>Parent learning summary</h1>
            <p>Track your child&apos;s daily practice, progress and rewards.</p>
          </div>
          <Link href="/parent/schedule" className="qb-btn" style={{ minHeight: 44 }}>
            Schedule learning
          </Link>
        </div>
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
              <input id="p-link-email" type="email" value={linkEmail} onChange={(e) => setLinkEmail(e.target.value)} required />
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
      <div className="qb-page-head" style={{ flexWrap: "wrap", gap: "0.75rem" }}>
        <div>
          <h1>{selectedChild ? `${selectedChild.full_name}'s learning` : "Learning summary"}</h1>
          <p>
            {selectedChild ? `${selectedChild.grade_code} · ` : ""}
            {metrics ? `${formatShortDate(metrics.period.start_date, timezone)} – ${formatShortDate(metrics.period.end_date, timezone)}` : "Loading…"}
          </p>
        </div>
        <div className="qb-actions" style={{ flexWrap: "wrap" }}>
          <Link
            href={selectedChild ? `/parent/schedule?child=${selectedChild.student_user_id}` : "/parent/schedule"}
            className="qb-btn"
            style={{ minHeight: 44 }}
          >
            <Calendar size={16} aria-hidden="true" /> Schedule learning
          </Link>
          {metrics && (
            <button type="button" className="qb-btn secondary" style={{ minHeight: 44 }} onClick={exportSummaryCsv}>
              <Download size={16} aria-hidden="true" /> Export summary
            </button>
          )}
        </div>
      </div>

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

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {notice && <div className="qb-card" role="status">{notice}</div>}

      {loadingIntel || !metrics ? (
        <div className="qb-home-grid" aria-busy="true">
          <div className="qb-card qb-skeleton" />
          <div className="qb-card qb-skeleton" />
        </div>
      ) : (
        <>
          {/* At a glance (5 compact tiles) */}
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
              <div className="qb-empty">
                <strong>Nothing scheduled for today</strong>
                Tap &ldquo;Add for today&rdquo; to set up quick practice.
              </div>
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
                    <span className="qb-pill">{a.status === "completed" ? "Done" : "To do"}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* What to do next (Recommendations) */}
          {metrics.recommendations.length > 0 && (
            <section className="qb-card" aria-label="What to do next">
              <h2 style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: 0 }}>
                <Sparkles size={18} aria-hidden="true" /> What to do next
              </h2>
              <div className="qb-list">
                {metrics.recommendations.map((rec) => (
                  <div key={rec.id} className="qb-row">
                    <div className="qb-row-main">
                      <strong>{rec.title}</strong>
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
                ))}
              </div>
            </section>
          )}

          {/* Subject Report (ranked by attention needed) */}
          <section className="qb-card" aria-label="Subject report">
            <h2 style={{ marginTop: 0 }}>Subject report</h2>
            {metrics.subjects.length === 0 ? (
              <div className="qb-empty">
                <strong>No subjects practised in this period</strong>
                Schedule 10 questions in any subject to get started.
              </div>
            ) : (
              <div className="qb-list">
                {metrics.subjects.map((s) => {
                  const isOpen = expandedSubject === s.subjectCode;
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
                          <span className="qb-pill">{s.status}</span>
                          {s.topics.length > 0 && (
                            <button
                              type="button"
                              className="qb-btn ghost"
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
              <h2 style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: 0 }}>
                <Clock size={18} aria-hidden="true" /> Learning habits
              </h2>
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
                  <Target size={16} aria-hidden="true" /> Save goal
                </button>
              </div>
            </section>

            <section className="qb-card" aria-label="Academic growth">
              <h2 style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: 0 }}>
                <TrendingUp size={18} aria-hidden="true" /> Academic growth
              </h2>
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
            <h2 style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginTop: 0 }}>
              <Gift size={18} aria-hidden="true" /> Rewards
            </h2>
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
              <div className="qb-empty">
                <strong>No earned rewards yet</strong>
                When your child meets a target on a rewarded assignment, it will appear here for you to mark as given.
              </div>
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
                        <CheckCircle2 size={16} aria-hidden="true" /> Mark as given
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
