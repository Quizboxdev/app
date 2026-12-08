"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Calendar, CheckCircle2, Clock, Flame, Gift, PlayCircle, Target } from "lucide-react";
import HeatmapChart from "@/components/charts/HeatmapChart";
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
  getLearnerLearningPlan,
  startScheduledAttempt,
  type LearnerPlanItem,
} from "@/lib/api/scheduled-assignments";
import { buildLearningHeatmapData } from "@/lib/scheduled-assignments/heatmap";
import { formatMoneyMinor, formatShortDate } from "@/lib/scheduled-assignments/metrics";
import { DEFAULT_TIMEZONE } from "@/lib/scheduled-assignments/timezone";
import { useLearningGoal } from "@/lib/scheduled-assignments/useLearningGoal";
import { userFacingError as errorMessage } from "@/lib/errors";

function rewardStatusMeta(status: string | null): { label: string; tone: QbPillTone } {
  switch (status) {
    case "fulfilled":
      return { label: "Reward delivered", tone: "success" };
    case "approved":
      return { label: "Reward approved", tone: "info" };
    case "earned":
      return { label: "Reward earned", tone: "success" };
    case "voided":
      return { label: "Reward voided", tone: "danger" };
    default:
      return { label: "Target reward", tone: "warning" };
  }
}

export default function StudentLearningPlanPage() {
  const router = useRouter();
  const userContext = useUserContext();
  const [studentUserId, setStudentUserId] = useState<string | null>(null);
  const [today, setToday] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [items, setItems] = useState<LearnerPlanItem[]>([]);
  const [tab, setTab] = useState<"today" | "upcoming" | "history">("today");
  const [busy, setBusy] = useState(true);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const goal = useLearningGoal({ studentUserId, timezone });

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const res = await getLearnerLearningPlan();
      if (userContext.userId) setStudentUserId(userContext.userId);
      setToday(res.today);
      setTimezone(res.timezone || DEFAULT_TIMEZONE);
      setItems(res.items);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [userContext]);

  useEffect(() => {
    void load();
  }, [load]);

  const todayItems = useMemo(
    () => items.filter((i) => i.local_date === today || (i.status === "overdue" && i.local_date <= today)),
    [items, today]
  );
  const upcomingItems = useMemo(
    () => items.filter((i) => i.local_date > today && i.status !== "completed"),
    [items, today]
  );
  const historyItems = useMemo(
    () => items.filter((i) => i.status === "completed"),
    [items]
  );

  const heatmapSummary = useMemo(
    () => buildLearningHeatmapData(items, 8, timezone),
    [items, timezone]
  );

  const visibleItems = tab === "today" ? todayItems : tab === "upcoming" ? upcomingItems : historyItems;
  const todayCompleted = todayItems.filter((i) => i.status === "completed").length;

  async function handleStart(item: LearnerPlanItem) {
    setStartingId(item.allocation_id);
    setError("");
    try {
      const res = await startScheduledAttempt(item.allocation_id);
      router.push(`/student/attempt/${res.attempt_id}`);
    } catch (e) {
      setError(errorMessage(e));
      setStartingId(null);
    }
  }

  if (busy) {
    return (
      <div className="qb-home-grid" aria-busy="true">
        <div className="qb-card qb-skeleton" />
        <div className="qb-card qb-skeleton" />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <QbPageHeader
        title="My Learning Plan"
        subtitle={`${today ? formatShortDate(today, timezone) : "Today"} · ${todayCompleted} of ${todayItems.length} done today`}
        actions={
          <Link href="/student" className="qb-btn ghost" style={{ minHeight: 44 }}>
            Back to Home
          </Link>
        }
      />

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {goal.error && <div className="qb-card qb-error" role="alert">{goal.error}</div>}
      {goal.savedNotice && <div className="qb-card qb-success" role="status">{goal.savedNotice}</div>}

      {/* 8-week Activity Heatmap & Daily Study Goal */}
      <div className="qb-grid cols-2" style={{ gap: "1rem" }}>
        <section className="qb-card" aria-label="8-week learning activity">
          <QbSectionTitle icon={<Flame size={ICON_SIZES.lg} aria-hidden="true" />}>
            8-week activity
          </QbSectionTitle>
          <HeatmapChart summary={heatmapSummary} timezone={timezone} />
        </section>

        <section className="qb-card" aria-label="Daily study goal">
          <QbSectionTitle icon={<Target size={ICON_SIZES.lg} aria-hidden="true" />}>
            Daily study goal
          </QbSectionTitle>
          <p className="qb-muted qb-small" style={{ marginTop: 0 }}>
            Set a daily target (5–180 minutes) to build your learning streak.
          </p>
          <div style={{ display: "flex", gap: "0.625rem", alignItems: "end", flexWrap: "wrap" }}>
            <div className="qb-field" style={{ flex: 1, minWidth: "9rem" }}>
              <label htmlFor="student-goal-mins">Target minutes per day</label>
              <input
                id="student-goal-mins"
                type="number"
                min={5}
                max={180}
                style={{ minHeight: 44 }}
                value={goal.goalMinutes}
                onChange={(e) => goal.setGoalMinutes(Number(e.target.value))}
              />
            </div>
            <button
              type="button"
              className="qb-btn secondary"
              style={{ minHeight: 44 }}
              disabled={goal.saving}
              onClick={() => void goal.saveGoal()}
            >
              <Target size={ICON_SIZES.md} aria-hidden="true" />
              {goal.saving ? "Saving…" : "Save goal"}
            </button>
          </div>
        </section>
      </div>

      <div className="qb-actions" role="tablist" aria-label="Learning plan views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "today"}
          className={`qb-btn ${tab === "today" ? "" : "ghost"}`}
          style={{ minHeight: 44 }}
          onClick={() => setTab("today")}
        >
          Today ({todayItems.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "upcoming"}
          className={`qb-btn ${tab === "upcoming" ? "" : "ghost"}`}
          style={{ minHeight: 44 }}
          onClick={() => setTab("upcoming")}
        >
          Upcoming ({upcomingItems.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "history"}
          className={`qb-btn ${tab === "history" ? "" : "ghost"}`}
          style={{ minHeight: 44 }}
          onClick={() => setTab("history")}
        >
          History ({historyItems.length})
        </button>
      </div>

      {visibleItems.length === 0 ? (
        <QbEmptyState
          title={
            tab === "today"
              ? "Nothing scheduled for today"
              : tab === "upcoming"
              ? "No upcoming scheduled work"
              : "No completed scheduled work yet"
          }
          action={
            tab === "today" ? (
              <Link href="/practise" className="qb-btn" style={{ minHeight: 44 }}>
                Practise a subject <ArrowRight size={ICON_SIZES.md} aria-hidden="true" />
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="qb-list">
          {visibleItems.map((item) => {
            const canStart =
              item.status === "available" ||
              item.status === "in_progress" ||
              (item.status === "overdue" && item.late_policy !== "block_late");
            const rewardMeta = item.reward ? rewardStatusMeta(item.reward.ledger_status) : null;
            return (
              <div key={item.allocation_id} className="qb-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", flex: 1, minWidth: "14rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "1.05rem" }}>{item.subject_name}</strong>
                    <QbPill tone="info">{item.origin === "school" ? "From Teacher" : "From Parent"}</QbPill>
                    {item.completed_late && <QbPill tone="warning">Late</QbPill>}
                    {item.status === "overdue" && <QbPill tone="danger">Overdue</QbPill>}
                  </div>
                  <div className="qb-muted qb-small">
                    {item.question_count} questions · Assigned by {item.assigned_by_name} · Due {formatShortDate(item.local_date, timezone)}
                  </div>
                  {item.target_score_pct !== null && (
                    <div className="qb-small" style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span>Target: {item.target_score_pct}%</span>
                      {item.reward && rewardMeta && (
                        <>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                            <Gift size={ICON_SIZES.sm} aria-hidden="true" />
                            {item.reward.reward_type === "cash"
                              ? formatMoneyMinor(item.reward.amount_minor, item.reward.currency_code)
                              : item.reward.noncash_label}
                          </span>
                          <QbPill tone={rewardMeta.tone}>{rewardMeta.label}</QbPill>
                        </>
                      )}
                    </div>
                  )}
                  {item.status === "completed" && (
                    <div className="qb-small" style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: "0.35rem" }}>
                      <CheckCircle2 size={ICON_SIZES.sm} aria-hidden="true" />
                      <span>
                        Score: {item.first_score_pct ?? 0}% ({item.first_correct ?? 0}/{item.first_total ?? item.question_count})
                        {item.target_met === true ? " · Target reached!" : item.target_met === false ? " · Keep practising!" : ""}
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  {item.status === "completed" && item.first_attempt_id ? (
                    <Link href={`/student/results/${item.first_attempt_id}`} className="qb-btn secondary" style={{ minHeight: 44 }}>
                      View results
                    </Link>
                  ) : item.status === "scheduled" ? (
                    <span className="qb-muted qb-small" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                      <Calendar size={ICON_SIZES.sm} aria-hidden="true" /> Opens {formatShortDate(item.local_date, timezone)}
                    </span>
                  ) : canStart ? (
                    <button
                      type="button"
                      className="qb-btn"
                      style={{ minHeight: 48 }}
                      disabled={startingId === item.allocation_id}
                      onClick={() => void handleStart(item)}
                    >
                      <PlayCircle size={ICON_SIZES.lg} aria-hidden="true" />{" "}
                      {startingId === item.allocation_id ? "Starting…" : item.status === "in_progress" ? "Continue" : "Start"}
                    </button>
                  ) : (
                    <span className="qb-muted qb-small" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                      <Clock size={ICON_SIZES.sm} aria-hidden="true" /> Closed
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
