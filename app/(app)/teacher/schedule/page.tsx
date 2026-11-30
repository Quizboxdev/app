"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Download, Users } from "lucide-react";
import { bootstrapUser } from "@/lib/auth";
import { listTeacherClasses } from "@/lib/api/teacher";
import {
  getEligibleSubjectsForLearner,
  getTeacherScheduledAnalytics,
  publishScheduledBatch,
  type EligibleSubject,
  type TeacherAllocationResultRow,
  type TeacherScheduledSummaryRow,
} from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatShortDate } from "@/lib/scheduled-assignments/metrics";
import { userFacingError as errorMessage } from "@/lib/errors";

const PRESETS = [10, 20, 30, 50] as const;

function localDateIso(offsetDays = 0, timezone = "Africa/Accra"): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
}

type RosterMember = { id: string; student_user_id: string; student_name: string };

export default function TeacherSchedulePage() {
  const [timezone, setTimezone] = useState("Africa/Accra");
  const [classes, setClasses] = useState<any[]>([]);
  const [classId, setClassId] = useState("");
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [audienceMode, setAudienceMode] = useState<"class" | "selected" | "individual">("class");
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [subjects, setSubjects] = useState<EligibleSubject[]>([]);
  const [subjectNodeId, setSubjectNodeId] = useState("");
  const [localDate, setLocalDate] = useState(() => localDateIso(0, "Africa/Accra"));
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [targetEnabled, setTargetEnabled] = useState(false);
  const [targetPct, setTargetPct] = useState(75);
  const [recognitionLabel, setRecognitionLabel] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishKey, setPublishKey] = useState(() => crypto.randomUUID());

  const [assignments, setAssignments] = useState<TeacherScheduledSummaryRow[]>([]);
  const [allocations, setAllocations] = useState<TeacherAllocationResultRow[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshAnalytics = useCallback(async (cid?: string) => {
    const data = await getTeacherScheduledAnalytics(cid || null);
    setAssignments(data.assignments);
    setAllocations(data.allocations);
    if (data.assignments.length > 0) {
      setSelectedAssignmentId((prev) =>
        data.assignments.some((a) => a.scheduled_assignment_id === prev) ? prev : data.assignments[0].scheduled_assignment_id
      );
    }
  }, []);

  useEffect(() => {
    bootstrapUser()
      .then(async (ctx) => {
        const tz = String((ctx.profile as any)?.timezone ?? "Africa/Accra");
        setTimezone(tz);
        setLocalDate(localDateIso(0, tz));
        const teacherId = String(ctx.teacherProfile?.id ?? "");
        if (!teacherId) throw new Error("Teacher profile not found.");
        const cls = await listTeacherClasses(teacherId);
        setClasses(cls);
        if (cls.length > 0) {
          setClassId(cls[0].id);
        }
        await refreshAnalytics(cls[0]?.id);
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, [refreshAnalytics]);

  useEffect(() => {
    if (!classId) {
      setRoster([]);
      setSubjects([]);
      return;
    }
    const supabase = getSupabaseBrowserClient();
    void (async () => {
      try {
        const { data, error: rErr } = await supabase
          .from("class_memberships")
          .select("id,student_user_id,student_name")
          .eq("class_id", classId)
          .eq("status", "active")
          .order("student_name");
        if (rErr) throw rErr;
        const rows = (data ?? []) as RosterMember[];
        setRoster(rows);
        setSelectedStudentIds(rows.map((r) => r.student_user_id));
        if (rows.length > 0) {
          const elig = await getEligibleSubjectsForLearner(rows[0].student_user_id).catch(() => ({ subjects: [] }));
          setSubjects(elig.subjects);
          if (elig.subjects.length > 0) setSubjectNodeId(elig.subjects[0].subject_node_id);
        } else {
          setSubjects([]);
        }
      } catch (e) {
        setError(errorMessage(e));
      }
    })();
    void refreshAnalytics(classId);
  }, [classId, refreshAnalytics]);

  const targetUserIds = useMemo(() => {
    if (audienceMode === "class") return roster.map((r) => r.student_user_id);
    if (audienceMode === "individual") return selectedStudentIds.slice(0, 1);
    return selectedStudentIds;
  }, [audienceMode, roster, selectedStudentIds]);

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (publishing) return;
    setError("");
    setNotice("");
    if (!classId || targetUserIds.length === 0) {
      setError("Choose a class with at least one active learner.");
      return;
    }
    if (!subjectNodeId) {
      setError("Choose an eligible subject.");
      return;
    }
    setPublishing(true);
    try {
      const res = await publishScheduledBatch({
        owner_role: "teacher",
        title: "Classwork",
        timezone,
        idempotency_key: publishKey,
        recurrence_type: "once",
        start_date: localDate,
        end_date: localDate,
        items: [
          {
            class_id: classId,
            student_user_ids: targetUserIds,
            subject_node_id: subjectNodeId,
            question_count: questionCount,
            target_score_pct: targetEnabled ? targetPct : null,
            late_policy: "no_late_reward",
            reward:
              targetEnabled && recognitionLabel.trim()
                ? {
                    reward_type: "noncash",
                    noncash_label: recognitionLabel.trim(),
                    min_score_pct: targetPct,
                    eligibility_policy: "first_on_time",
                  }
                : null,
          },
        ],
      });
      setPublishKey(crypto.randomUUID());
      setNotice(
        res.idempotent_replay
          ? "Already published — no duplicates created."
          : `Published classwork to ${targetUserIds.length} learner${targetUserIds.length === 1 ? "" : "s"}.`
      );
      await refreshAnalytics(classId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPublishing(false);
    }
  }

  const activeAllocations = useMemo(
    () => allocations.filter((a) => !selectedAssignmentId || a.scheduled_assignment_id === selectedAssignmentId),
    [allocations, selectedAssignmentId]
  );

  const interventionLearners = useMemo(
    () =>
      activeAllocations.filter(
        (a) =>
          (a.status === "completed" && a.target_met === false) ||
          (a.status !== "completed" && Date.parse(a.due_at) < Date.now())
      ),
    [activeAllocations]
  );

  function exportClassCsv() {
    const lines = [
      "Student,Subject,Assignment,Date,Status,First Score,On Time,Target Met",
      ...activeAllocations.map(
        (a) =>
          `"${a.student_name}","${a.subject_name}","${a.title}",${a.local_date},${a.status},${a.first_score_pct ?? "Not submitted"},${a.status === "completed" ? (!a.completed_late ? "Yes" : "Late") : "-"},${a.target_met === null ? "-" : a.target_met ? "Yes" : "No"}`
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `class-scheduled-report-${localDate}.csv`;
    link.click();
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      <div className="qb-page-head">
        <div>
          <h1>Schedule classwork</h1>
          <p>Assign practice or assessment to your whole class, a group, or one student in seconds.</p>
        </div>
        <Link href="/teacher" className="qb-btn secondary" style={{ minHeight: 44 }}>
          Teacher dashboard
        </Link>
      </div>

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {notice && <div className="qb-card" role="status">{notice}</div>}

      <form onSubmit={handlePublish} className="qb-card qb-form">
        <div className="qb-grid cols-2" style={{ gap: "1rem" }}>
          <div className="qb-field">
            <label htmlFor="tch-class">Class</label>
            <select id="tch-class" style={{ minHeight: 44 }} value={classId} onChange={(e) => setClassId(e.target.value)}>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.class_name} · {c.grade}
                </option>
              ))}
            </select>
          </div>

          <div className="qb-field">
            <label htmlFor="tch-audience">Who is this for?</label>
            <select
              id="tch-audience"
              style={{ minHeight: 44 }}
              value={audienceMode}
              onChange={(e) => setAudienceMode(e.target.value as any)}
            >
              <option value="class">My whole class ({roster.length} learners)</option>
              <option value="selected">Selected students</option>
              <option value="individual">Individual student</option>
            </select>
          </div>
        </div>

        {audienceMode !== "class" && roster.length > 0 && (
          <div className="qb-field">
            <label>Choose learner{audienceMode === "selected" ? "s" : ""}</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              {roster.map((r) => {
                const checked = selectedStudentIds.includes(r.student_user_id);
                return (
                  <button
                    key={r.student_user_id}
                    type="button"
                    className={`qb-btn ${checked ? "" : "ghost"}`}
                    style={{ minHeight: 44 }}
                    onClick={() => {
                      if (audienceMode === "individual") {
                        setSelectedStudentIds([r.student_user_id]);
                      } else {
                        setSelectedStudentIds((prev) =>
                          prev.includes(r.student_user_id)
                            ? prev.filter((id) => id !== r.student_user_id)
                            : [...prev, r.student_user_id]
                        );
                      }
                    }}
                  >
                    {r.student_name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="qb-grid cols-2" style={{ gap: "1rem" }}>
          <div className="qb-field">
            <label htmlFor="tch-date">Date</label>
            <input id="tch-date" type="date" style={{ minHeight: 44 }} value={localDate} onChange={(e) => setLocalDate(e.target.value)} />
          </div>

          <div className="qb-field">
            <label htmlFor="tch-subject">Subject</label>
            <select id="tch-subject" style={{ minHeight: 44 }} value={subjectNodeId} onChange={(e) => setSubjectNodeId(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.subject_node_id} value={s.subject_node_id}>
                  {s.subject_name} ({s.available_count} questions)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="qb-actions" style={{ flexWrap: "wrap" }}>
          {PRESETS.map((n) => (
            <button
              key={n}
              type="button"
              className={`qb-btn ${questionCount === n ? "" : "ghost"}`}
              style={{ minHeight: 44, minWidth: 60 }}
              onClick={() => setQuestionCount(n)}
            >
              {n} questions
            </button>
          ))}
        </div>

        <div>
          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: 44, cursor: "pointer" }}>
            <input type="checkbox" checked={targetEnabled} onChange={(e) => setTargetEnabled(e.target.checked)} />
            Set target score &amp; class recognition (non-cash only)
          </label>
          {targetEnabled && (
            <div className="qb-grid cols-2" style={{ gap: "1rem", marginTop: "0.5rem" }}>
              <div className="qb-field">
                <label htmlFor="tch-target">Target score (%)</label>
                <input id="tch-target" type="number" min="40" max="100" style={{ minHeight: 44 }} value={targetPct} onChange={(e) => setTargetPct(Number(e.target.value))} />
              </div>
              <div className="qb-field">
                <label htmlFor="tch-recog">Recognition badge / certificate (optional)</label>
                <input id="tch-recog" type="text" style={{ minHeight: 44 }} value={recognitionLabel} onChange={(e) => setRecognitionLabel(e.target.value)} placeholder="e.g. Gold Star Certificate" />
              </div>
            </div>
          )}
        </div>

        <button type="submit" className="qb-btn" style={{ minHeight: 48 }} disabled={publishing || targetUserIds.length === 0}>
          <Check size={18} aria-hidden="true" /> {publishing ? "Publishing…" : `Publish to ${targetUserIds.length} learner${targetUserIds.length === 1 ? "" : "s"}`}
        </button>
      </form>

      {/* Class Summary & Results */}
      <section className="qb-card" aria-label="Class scheduled results">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: "0.4rem" }}>
            <Users size={18} aria-hidden="true" /> Class results
          </h2>
          {activeAllocations.length > 0 && (
            <button type="button" className="qb-btn secondary" style={{ minHeight: 44 }} onClick={exportClassCsv}>
              <Download size={16} aria-hidden="true" /> Export CSV
            </button>
          )}
        </div>

        {assignments.length === 0 ? (
          <div className="qb-empty">
            <strong>No scheduled classwork yet</strong>
            Publish your first classwork above to see completion and scores here.
          </div>
        ) : (
          <>
            <div className="qb-list" style={{ marginBottom: "1rem" }}>
              {assignments.map((a) => (
                <button
                  key={a.scheduled_assignment_id}
                  type="button"
                  className="qb-row"
                  style={{ textAlign: "left", background: selectedAssignmentId === a.scheduled_assignment_id ? "var(--qb-surface-muted)" : undefined }}
                  onClick={() => setSelectedAssignmentId(a.scheduled_assignment_id)}
                >
                  <div className="qb-row-main">
                    <strong>{a.subject_name} · {formatShortDate(a.local_date, timezone)}</strong>
                    <span>
                      {a.completed_count}/{a.assigned_count} completed ({a.on_time_count} on time) ·{" "}
                      {a.avg_first_score !== null ? `Avg ${a.avg_first_score}% (submitters only)` : "No submissions yet"}
                    </span>
                  </div>
                  <span className="qb-pill">{a.question_count}q</span>
                </button>
              ))}
            </div>

            {interventionLearners.length > 0 && (
              <div className="qb-card" style={{ marginBottom: "1rem" }}>
                <strong>Needs follow-up ({interventionLearners.length})</strong>
                <p className="qb-muted qb-small">Learners with missing submissions or scores below target:</p>
                <div className="qb-list">
                  {interventionLearners.slice(0, 10).map((l) => (
                    <div key={l.allocation_id} className="qb-row">
                      <div className="qb-row-main">
                        <strong>{l.student_name}</strong>
                        <span>
                          {l.status === "completed" ? `Scored ${l.first_score_pct ?? 0}% (below target)` : "Not submitted yet"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="qb-btn ghost"
                        style={{ minHeight: 44 }}
                        onClick={() => {
                          setAudienceMode("individual");
                          setSelectedStudentIds([l.student_user_id]);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Schedule revision
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
