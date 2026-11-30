"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Calendar, CheckCircle2, Clock, Gift, PlayCircle } from "lucide-react";
import {
  getLearnerLearningPlan,
  startScheduledAttempt,
  type LearnerPlanItem,
} from "@/lib/api/scheduled-assignments";
import { formatMoneyMinor, formatShortDate } from "@/lib/scheduled-assignments/metrics";
import { userFacingError as errorMessage } from "@/lib/errors";

export default function StudentLearningPlanPage() {
  const router = useRouter();
  const [today, setToday] = useState("");
  const [timezone, setTimezone] = useState("Africa/Accra");
  const [items, setItems] = useState<LearnerPlanItem[]>([]);
  const [tab, setTab] = useState<"today" | "upcoming" | "history">("today");
  const [busy, setBusy] = useState(true);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const res = await getLearnerLearningPlan();
      setToday(res.today);
      setTimezone(res.timezone);
      setItems(res.items);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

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
      <div className="qb-page-head">
        <div>
          <h1>My Learning Plan</h1>
          <p>
            {today ? formatShortDate(today, timezone) : "Today"} · {todayCompleted} of {todayItems.length} done today
          </p>
        </div>
        <Link href="/student" className="qb-btn ghost" style={{ minHeight: 44 }}>
          Back to Home
        </Link>
      </div>

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}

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
        <div className="qb-card qb-empty">
          <strong>
            {tab === "today"
              ? "Nothing scheduled for today"
              : tab === "upcoming"
              ? "No upcoming scheduled work"
              : "No completed scheduled work yet"}
          </strong>
          {tab === "today" && (
            <Link href="/practise" className="qb-btn" style={{ marginTop: "0.75rem", minHeight: 44 }}>
              Practise a subject <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
      ) : (
        <div className="qb-list">
          {visibleItems.map((item) => {
            const canStart = item.status === "available" || item.status === "in_progress" || (item.status === "overdue" && item.late_policy !== "block_late");
            return (
              <div key={item.allocation_id} className="qb-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", flex: 1, minWidth: "14rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "1.05rem" }}>{item.subject_name}</strong>
                    <span className="qb-pill">{item.origin === "school" ? "From Teacher" : "From Parent"}</span>
                    {item.completed_late && <span className="qb-pill">Late</span>}
                    {item.status === "overdue" && <span className="qb-pill">Overdue</span>}
                  </div>
                  <div className="qb-muted qb-small">
                    {item.question_count} questions · Assigned by {item.assigned_by_name} · Due {formatShortDate(item.local_date, timezone)}
                  </div>
                  {item.target_score_pct !== null && (
                    <div className="qb-small">
                      Target: {item.target_score_pct}%
                      {item.reward && (
                        <span>
                          {" · "}
                          <Gift size={13} aria-hidden="true" style={{ verticalAlign: "text-bottom" }} />{" "}
                          {item.reward.reward_type === "cash"
                            ? formatMoneyMinor(item.reward.amount_minor, item.reward.currency_code)
                            : item.reward.noncash_label}
                          {item.reward.ledger_status ? ` (${item.reward.ledger_status})` : ""}
                        </span>
                      )}
                    </div>
                  )}
                  {item.status === "completed" && (
                    <div className="qb-small" style={{ fontWeight: 600 }}>
                      <CheckCircle2 size={14} aria-hidden="true" style={{ verticalAlign: "text-bottom" }} /> Score: {item.first_score_pct ?? 0}% ({item.first_correct ?? 0}/{item.first_total ?? item.question_count})
                      {item.target_met === true ? " · Target reached!" : item.target_met === false ? " · Keep practising!" : ""}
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
                      <Calendar size={14} aria-hidden="true" /> Opens {formatShortDate(item.local_date, timezone)}
                    </span>
                  ) : canStart ? (
                    <button
                      type="button"
                      className="qb-btn"
                      style={{ minHeight: 48 }}
                      disabled={startingId === item.allocation_id}
                      onClick={() => void handleStart(item)}
                    >
                      <PlayCircle size={18} aria-hidden="true" />{" "}
                      {startingId === item.allocation_id ? "Starting…" : item.status === "in_progress" ? "Continue" : "Start"}
                    </button>
                  ) : (
                    <span className="qb-muted qb-small" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                      <Clock size={14} aria-hidden="true" /> Closed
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
