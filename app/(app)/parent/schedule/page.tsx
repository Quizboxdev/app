"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Calendar, Check, ChevronDown, ChevronUp, Plus, Sparkles, Trash2 } from "lucide-react";
import { useUserContext } from "@/components/WorkspaceProvider";
import {
  getEligibleSubjectsForLearner,
  listAssignmentTemplates,
  listGuardianChildren,
  listParentScheduledAssignments,
  manageScheduledAssignment,
  publishScheduledBatch,
  requestGuardianLink,
  type AssignmentTemplate,
  type EligibleSubject,
  type GuardianChild,
  type ScheduledDraftItem,
} from "@/lib/api/scheduled-assignments";
import { formatMoneyMinor, formatShortDate, minCorrectRequired } from "@/lib/scheduled-assignments/metrics";
import { userFacingError as errorMessage } from "@/lib/errors";

const QUESTION_PRESETS = [10, 20, 30, 50] as const;
const SCORE_TARGETS = [50, 60, 70, 75, 80, 85, 90, 100] as const;

function localDateIso(offsetDays = 0, timezone = "Africa/Accra"): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
}

export default function ParentSchedulePage() {
  const searchParams = useSearchParams();
  const userContext = useUserContext();
  const [userId, setUserId] = useState("");
  const [timezone, setTimezone] = useState("Africa/Accra");
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState("");
  const [subjects, setSubjects] = useState<EligibleSubject[]>([]);
  const [templates, setTemplates] = useState<AssignmentTemplate[]>([]);
  const [published, setPublished] = useState<any[]>([]);
  const [busy, setBusy] = useState(true);
  const [loadingSubjects, setLoadingSubjects] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Link child empty-state form
  const [linkEmail, setLinkEmail] = useState("");
  const [linking, setLinking] = useState(false);

  // Builder state
  const [dayMode, setDayMode] = useState<"today" | "tomorrow" | "pick">("today");
  const [pickedDate, setPickedDate] = useState(() => localDateIso(0, "Africa/Accra"));
  const [subjectNodeId, setSubjectNodeId] = useState("");
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [targetEnabled, setTargetEnabled] = useState(false);
  const [targetPct, setTargetPct] = useState<number>(80);
  const [rewardKind, setRewardKind] = useState<"none" | "cash" | "noncash">("none");
  const [cashGhs, setCashGhs] = useState("5.00");
  const [noncashLabel, setNoncashLabel] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [difficulty, setDifficulty] = useState<"mixed" | "easy" | "medium" | "hard">("mixed");
  const [selectedTopicId, setSelectedTopicId] = useState("");
  const [recurrenceType, setRecurrenceType] = useState<"once" | "weekdays" | "custom_days">("once");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [endDate, setEndDate] = useState(() => localDateIso(4, "Africa/Accra"));

  // Draft queue & idempotent publish
  const [drafts, setDrafts] = useState<ScheduledDraftItem[]>([]);
  const [publishKey, setPublishKey] = useState(() => crypto.randomUUID());
  const [publishing, setPublishing] = useState(false);
  const [calendarTab, setCalendarTab] = useState<"upcoming" | "completed" | "missed">("upcoming");
  const [showHelp, setShowHelp] = useState(false);

  const selectedChild = useMemo(
    () => children.find((c) => c.student_user_id === selectedChildId) ?? null,
    [children, selectedChildId]
  );

  const activeDate = useMemo(() => {
    if (dayMode === "today") return localDateIso(0, timezone);
    if (dayMode === "tomorrow") return localDateIso(1, timezone);
    return pickedDate;
  }, [dayMode, pickedDate, timezone]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.subject_node_id === subjectNodeId) ?? null,
    [subjects, subjectNodeId]
  );

  const refreshAll = useCallback(async (uid: string) => {
    const [kids, tpls, existing] = await Promise.all([
      listGuardianChildren(),
      listAssignmentTemplates().catch(() => []),
      listParentScheduledAssignments(uid).catch(() => []),
    ]);
    setChildren(kids);
    setTemplates(tpls);
    setPublished(existing);
    if (kids.length >= 1) {
      setSelectedChildId((prev) => {
        const prefillChild = searchParams.get("child");
        if (prefillChild && kids.some((k) => k.student_user_id === prefillChild)) return prefillChild;
        if (prev && kids.some((k) => k.student_user_id === prev)) return prev;
        return kids[0].student_user_id;
      });
    }
  }, [searchParams]);

  useEffect(() => {
    Promise.resolve(userContext)
      .then(async (ctx) => {
        setUserId(ctx.userId);
        const tz = String((ctx.profile as any)?.timezone ?? "Africa/Accra");
        setTimezone(tz);
        setPickedDate(localDateIso(0, tz));
        setEndDate(localDateIso(4, tz));
        await refreshAll(ctx.userId);
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, [refreshAll, userContext]);

  useEffect(() => {
    if (!selectedChildId) {
      setSubjects([]);
      setSubjectNodeId("");
      return;
    }
    setLoadingSubjects(true);
    getEligibleSubjectsForLearner(selectedChildId)
      .then((res) => {
        setSubjects(res.subjects);
        const prefillSubj = searchParams.get("subject");
        const matched = prefillSubj
          ? res.subjects.find((s) => s.subject_code === prefillSubj || s.subject_name === prefillSubj)
          : null;
        if (matched) {
          setSubjectNodeId(matched.subject_node_id);
        } else if (res.subjects.length > 0) {
          setSubjectNodeId((prev) =>
            res.subjects.some((s) => s.subject_node_id === prev) ? prev : res.subjects[0].subject_node_id
          );
        } else {
          setSubjectNodeId("");
        }
        const prefillCount = Number(searchParams.get("count") ?? 0);
        if (prefillCount > 0 && QUESTION_PRESETS.includes(prefillCount as any)) {
          setQuestionCount(prefillCount);
        }
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoadingSubjects(false));
  }, [selectedChildId, searchParams]);

  const parsedCashMinor = useMemo(() => {
    const n = Number(cashGhs);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [cashGhs]);

  function addDraft(e?: FormEvent) {
    if (e) e.preventDefault();
    setError("");
    setNotice("");
    if (!selectedChild || !selectedSubject) {
      setError("Please choose your child and a subject first.");
      return;
    }
    if (selectedSubject.available_count < questionCount) {
      setError(`Only ${selectedSubject.available_count} approved questions are available for ${selectedSubject.subject_name}.`);
      return;
    }
    if (targetEnabled && rewardKind === "cash" && parsedCashMinor <= 0) {
      setError("Enter a reward amount greater than 0, or turn off cash reward.");
      return;
    }
    if (targetEnabled && rewardKind === "noncash" && !noncashLabel.trim()) {
      setError("Enter a short description for the gift or privilege reward.");
      return;
    }

    const reward =
      targetEnabled && rewardKind !== "none"
        ? {
            reward_type: rewardKind,
            currency_code: "GHS",
            amount_minor: rewardKind === "cash" ? parsedCashMinor : 0,
            noncash_label: rewardKind === "noncash" ? noncashLabel.trim() : undefined,
            min_score_pct: targetPct,
            eligibility_policy: "first_on_time" as const,
          }
        : null;

    const item: ScheduledDraftItem = {
      draft_id: crypto.randomUUID(),
      student_user_ids: [selectedChild.student_user_id],
      subject_node_id: selectedSubject.subject_node_id,
      subject_name: selectedSubject.subject_name,
      subject_code: selectedSubject.subject_code,
      question_count: questionCount,
      difficulty,
      topic_node_ids: selectedTopicId ? [selectedTopicId] : [],
      target_score_pct: targetEnabled ? targetPct : null,
      late_policy: "no_late_reward",
      reward,
    };

    setDrafts((prev) => [...prev, item]);
    setPublishKey(crypto.randomUUID());
    setNotice(`Added ${selectedSubject.subject_name} (${questionCount} questions) to your plan.`);
  }

  function addAllEligibleSubjects() {
    if (!selectedChild || !subjects.length) return;
    const eligible = subjects.filter((s) => s.available_count >= Math.min(questionCount, 10));
    const added: ScheduledDraftItem[] = eligible.map((s) => {
      const count = s.available_count >= questionCount ? questionCount : 10;
      return {
        draft_id: crypto.randomUUID(),
        student_user_ids: [selectedChild.student_user_id],
        subject_node_id: s.subject_node_id,
        subject_name: s.subject_name,
        subject_code: s.subject_code,
        question_count: count,
        difficulty: "mixed",
        target_score_pct: targetEnabled ? targetPct : null,
        late_policy: "no_late_reward",
        reward: null,
      };
    });
    setDrafts((prev) => [...prev, ...added]);
    setPublishKey(crypto.randomUUID());
    setNotice(`Added ${added.length} available subject${added.length === 1 ? "" : "s"} for ${selectedChild.full_name}. Review below before scheduling.`);
  }

  function applyTemplate(tpl: AssignmentTemplate) {
    setQuestionCount(tpl.question_count);
    if (tpl.target_score_pct != null) {
      setTargetEnabled(true);
      setTargetPct(Number(tpl.target_score_pct));
    }
    if (tpl.is_multi_subject && selectedChild && subjects.length > 0) {
      const eligible = subjects.filter((s) => s.available_count >= tpl.question_count);
      if (eligible.length > 0) {
        const added: ScheduledDraftItem[] = eligible.map((s) => ({
          draft_id: crypto.randomUUID(),
          student_user_ids: [selectedChild.student_user_id],
          subject_node_id: s.subject_node_id,
          subject_name: s.subject_name,
          subject_code: s.subject_code,
          question_count: tpl.question_count,
          difficulty: "mixed",
          target_score_pct: tpl.target_score_pct ?? null,
          late_policy: "no_late_reward",
          reward: null,
        }));
        setDrafts((prev) => [...prev, ...added]);
        setPublishKey(crypto.randomUUID());
        setNotice(`Applied "${tpl.name}" across ${added.length} subjects.`);
        return;
      }
    }
    setNotice(`Selected "${tpl.name}" (${tpl.question_count} questions). Choose a subject and click Add to plan.`);
  }

  async function publishAll() {
    if (!drafts.length || publishing) return;
    setPublishing(true);
    setError("");
    setNotice("");
    try {
      const res = await publishScheduledBatch({
        owner_role: "parent_guardian",
        title: selectedChild ? `${selectedChild.full_name}'s Learning Plan` : "Learning Plan",
        timezone,
        idempotency_key: publishKey,
        recurrence_type: recurrenceType,
        recurrence_days: recurrenceType === "custom_days" ? recurrenceDays : undefined,
        start_date: activeDate,
        end_date: recurrenceType === "once" ? activeDate : endDate >= activeDate ? endDate : activeDate,
        items: drafts.map((d) => ({
          student_user_ids: d.student_user_ids,
          class_id: d.class_id,
          subject_node_id: d.subject_node_id,
          question_count: d.question_count,
          title: d.title,
          difficulty: d.difficulty,
          topic_node_ids: d.topic_node_ids,
          target_score_pct: d.target_score_pct,
          late_policy: d.late_policy,
          reward: d.reward,
        })),
      });
      setDrafts([]);
      setPublishKey(crypto.randomUUID());
      setNotice(
        res.idempotent_replay
          ? "Already scheduled — no duplicates were created."
          : `Scheduled ${res.assignment_ids.length} assignment${res.assignment_ids.length === 1 ? "" : "s"} for ${formatShortDate(activeDate, timezone)}.`
      );
      if (userId) await refreshAll(userId);
    } catch (e) {
      // Preserve drafts and publishKey so user can safely retry without duplicates
      setError(`We couldn't save your plan (${errorMessage(e)}). Your selections are still here. Try again.`);
    } finally {
      setPublishing(false);
    }
  }

  async function handleLinkChild(e: FormEvent) {
    e.preventDefault();
    if (!linkEmail.trim() || linking) return;
    setLinking(true);
    setError("");
    try {
      await requestGuardianLink(linkEmail.trim(), true, true);
      setNotice("Link request sent. Once verified, your child will appear here.");
      setLinkEmail("");
      if (userId) await refreshAll(userId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLinking(false);
    }
  }

  const totalDraftQuestions = drafts.reduce((s, d) => s + d.question_count, 0);
  const estMinutes = Math.round(totalDraftQuestions * 1.2);
  const maxCashMinor = drafts.reduce((s, d) => s + (d.reward?.reward_type === "cash" ? d.reward.amount_minor ?? 0 : 0), 0);
  const noncashCount = drafts.filter((d) => d.reward?.reward_type === "noncash").length;

  const filteredPublished = useMemo(() => {
    const now = Date.now();
    return published.filter((sa) => {
      const alloc = sa.scheduled_assignment_allocations?.[0];
      const status = alloc?.status ?? sa.status;
      const dueMs = Date.parse(sa.due_at);
      if (calendarTab === "completed") return status === "completed";
      if (calendarTab === "missed") return status !== "completed" && status !== "cancelled" && dueMs < now;
      return status !== "completed" && status !== "cancelled" && dueMs >= now;
    });
  }, [published, calendarTab]);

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
          <h1>Schedule learning</h1>
          <p>Pick a day, choose a subject, and add to your child&apos;s plan in seconds.</p>
        </div>
        <div className="qb-actions">
          <button type="button" className="qb-btn ghost" onClick={() => setShowHelp((v) => !v)}>
            {showHelp ? "Hide guide" : "How it works"}
          </button>
          <Link href="/parent" className="qb-btn secondary">
            Back to summary
          </Link>
        </div>
      </div>

      {showHelp && (
        <section className="qb-card" aria-label="How scheduling works">
          <strong>How it works</strong>
          <p className="qb-muted" style={{ margin: "0.5rem 0 0" }}>
            1. Choose a day → 2. Choose your child and subject → 3. Pick how many questions → 4. Add an optional target and reward → 5. Click Schedule assignments.
          </p>
        </section>
      )}

      {error && (
        <div className="qb-card qb-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="qb-card" role="status" style={{ borderColor: "var(--qb-success)" }}>
          {notice}
        </div>
      )}

      {children.length === 0 ? (
        <section className="qb-card">
          <h2>Link your child to start scheduling learning</h2>
          <p className="qb-muted">
            Enter your child&apos;s QuizBox email address to send a guardian link request.
          </p>
          <form onSubmit={handleLinkChild} className="qb-form" style={{ maxWidth: "28rem", marginTop: "1rem" }}>
            <div className="qb-field">
              <label htmlFor="link-child-email">Child&apos;s email address</label>
              <input
                id="link-child-email"
                type="email"
                value={linkEmail}
                onChange={(e) => setLinkEmail(e.target.value)}
                placeholder="e.g. ama@school.edu.gh"
                required
              />
            </div>
            <button type="submit" className="qb-btn" style={{ minHeight: 44 }} disabled={linking}>
              {linking ? "Sending request…" : "Request guardian link"}
            </button>
          </form>
        </section>
      ) : (
        <>
          {/* Ready-made packages */}
          {templates.length > 0 && (
            <section className="qb-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
                <strong style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                  <Sparkles size={16} aria-hidden="true" /> Ready-made packages
                </strong>
                <button
                  type="button"
                  className="qb-btn secondary"
                  style={{ minHeight: 44 }}
                  disabled={!subjects.length}
                  onClick={addAllEligibleSubjects}
                >
                  Add all subjects ({subjects.length})
                </button>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="qb-btn ghost"
                    style={{ minHeight: 44 }}
                    onClick={() => applyTemplate(tpl)}
                    title={tpl.description}
                  >
                    {tpl.name} ({tpl.question_count}q)
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Compact single-screen scheduler */}
          <form onSubmit={addDraft} className="qb-card qb-form">
            {/* 1. Choose a day */}
            <fieldset style={{ border: "none", padding: 0, margin: 0 }}>
              <legend style={{ fontWeight: 650, marginBottom: "0.5rem" }}>1. Choose a day</legend>
              <div className="qb-actions" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`qb-btn ${dayMode === "today" ? "" : "ghost"}`}
                  style={{ minHeight: 44 }}
                  onClick={() => setDayMode("today")}
                >
                  Today ({formatShortDate(localDateIso(0, timezone), timezone)})
                </button>
                <button
                  type="button"
                  className={`qb-btn ${dayMode === "tomorrow" ? "" : "ghost"}`}
                  style={{ minHeight: 44 }}
                  onClick={() => setDayMode("tomorrow")}
                >
                  Tomorrow ({formatShortDate(localDateIso(1, timezone), timezone)})
                </button>
                <button
                  type="button"
                  className={`qb-btn ${dayMode === "pick" ? "" : "ghost"}`}
                  style={{ minHeight: 44 }}
                  onClick={() => setDayMode("pick")}
                >
                  <Calendar size={16} aria-hidden="true" /> Pick a date
                </button>
              </div>
              {dayMode === "pick" && (
                <div className="qb-field" style={{ marginTop: "0.75rem", maxWidth: "16rem" }}>
                  <label htmlFor="pick-date">Date ({timezone})</label>
                  <input
                    id="pick-date"
                    type="date"
                    value={pickedDate}
                    min={localDateIso(0, timezone)}
                    onChange={(e) => setPickedDate(e.target.value)}
                  />
                </div>
              )}
            </fieldset>

            {/* 2. Choose your child */}
            <div className="qb-field">
              <label htmlFor="select-child">2. Choose your child</label>
              <select
                id="select-child"
                value={selectedChildId}
                style={{ minHeight: 44 }}
                onChange={(e) => {
                  setSelectedChildId(e.target.value);
                  setSelectedTopicId("");
                }}
              >
                {children.map((c) => (
                  <option key={c.student_user_id} value={c.student_user_id}>
                    {c.full_name} · {c.grade_code}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Choose a subject */}
            <div className="qb-field">
              <label htmlFor="select-subject">3. Choose a subject</label>
              {loadingSubjects ? (
                <p className="qb-muted">Checking available subjects…</p>
              ) : subjects.length === 0 ? (
                <div className="qb-empty">
                  <strong>No approved subjects available for {selectedChild?.grade_code} yet</strong>
                  Questions are still being prepared for this grade.
                </div>
              ) : (
                <select
                  id="select-subject"
                  value={subjectNodeId}
                  style={{ minHeight: 44 }}
                  onChange={(e) => {
                    setSubjectNodeId(e.target.value);
                    setSelectedTopicId("");
                  }}
                >
                  {subjects.map((s) => (
                    <option key={s.subject_node_id} value={s.subject_node_id}>
                      {s.subject_name} ({s.available_count} questions ready)
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 4. How many questions? */}
            <fieldset style={{ border: "none", padding: 0, margin: 0 }}>
              <legend style={{ fontWeight: 650, marginBottom: "0.5rem" }}>4. How many questions?</legend>
              <div className="qb-actions" style={{ flexWrap: "wrap" }}>
                {QUESTION_PRESETS.map((n) => {
                  const disabled = Boolean(selectedSubject && selectedSubject.available_count < n);
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`qb-btn ${questionCount === n ? "" : "ghost"}`}
                      style={{ minWidth: 64, minHeight: 44 }}
                      disabled={disabled}
                      onClick={() => setQuestionCount(n)}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* 5. Target and reward (optional) */}
            <div style={{ borderTop: "1px solid var(--qb-border)", paddingTop: "1rem" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", minHeight: 44, cursor: "pointer", fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={targetEnabled}
                  onChange={(e) => {
                    setTargetEnabled(e.target.checked);
                    if (!e.target.checked) setRewardKind("none");
                  }}
                />
                5. Set a target score and optional reward
              </label>

              {targetEnabled && (
                <div className="qb-grid cols-2" style={{ marginTop: "0.75rem", gap: "1rem" }}>
                  <div className="qb-field">
                    <label htmlFor="target-pct">Minimum score</label>
                    <select
                      id="target-pct"
                      style={{ minHeight: 44 }}
                      value={targetPct}
                      onChange={(e) => setTargetPct(Number(e.target.value))}
                    >
                      {SCORE_TARGETS.map((pct) => (
                        <option key={pct} value={pct}>
                          {pct}%
                        </option>
                      ))}
                    </select>
                    <span className="qb-muted qb-small">
                      Your child needs at least {minCorrectRequired(questionCount, targetPct)} correct answers out of {questionCount} to reach this target.
                    </span>
                  </div>

                  <div className="qb-field">
                    <label htmlFor="reward-kind">Reward type</label>
                    <select
                      id="reward-kind"
                      style={{ minHeight: 44 }}
                      value={rewardKind}
                      onChange={(e) => setRewardKind(e.target.value as any)}
                    >
                      <option value="none">Target only (no reward)</option>
                      <option value="cash">Cash promise (GHS)</option>
                      <option value="noncash">Gift or privilege</option>
                    </select>
                  </div>

                  {rewardKind === "cash" && (
                    <div className="qb-field">
                      <label htmlFor="reward-cash">Amount (GHS)</label>
                      <input
                        id="reward-cash"
                        type="number"
                        step="0.50"
                        min="0.50"
                        style={{ minHeight: 44 }}
                        value={cashGhs}
                        onChange={(e) => setCashGhs(e.target.value)}
                      />
                      <span className="qb-muted qb-small">
                        Recorded as a parent promise — QuizBox does not process cash payouts.
                      </span>
                    </div>
                  )}

                  {rewardKind === "noncash" && (
                    <div className="qb-field">
                      <label htmlFor="reward-noncash">Gift or privilege</label>
                      <input
                        id="reward-noncash"
                        type="text"
                        style={{ minHeight: 44 }}
                        value={noncashLabel}
                        onChange={(e) => setNoncashLabel(e.target.value)}
                        placeholder="e.g. 30 min extra playtime or ice cream"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Advanced Controls */}
            <div>
              <button
                type="button"
                className="qb-btn ghost"
                style={{ minHeight: 44 }}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                More options (topic, difficulty, repeat days)
              </button>
              {showAdvanced && (
                <div className="qb-grid cols-2" style={{ marginTop: "0.75rem", gap: "1rem" }}>
                  <div className="qb-field">
                    <label htmlFor="adv-topic">Topic focus (optional)</label>
                    <select
                      id="adv-topic"
                      style={{ minHeight: 44 }}
                      value={selectedTopicId}
                      onChange={(e) => setSelectedTopicId(e.target.value)}
                    >
                      <option value="">All topics (balanced general practice)</option>
                      {(selectedSubject?.topics ?? []).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({t.available}q)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="qb-field">
                    <label htmlFor="adv-diff">Difficulty</label>
                    <select
                      id="adv-diff"
                      style={{ minHeight: 44 }}
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value as any)}
                    >
                      <option value="mixed">Mixed</option>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                  </div>

                  <div className="qb-field">
                    <label htmlFor="adv-repeat">Repeat</label>
                    <select
                      id="adv-repeat"
                      style={{ minHeight: 44 }}
                      value={recurrenceType}
                      onChange={(e) => setRecurrenceType(e.target.value as any)}
                    >
                      <option value="once">Just this day</option>
                      <option value="weekdays">Every weekday (Mon–Fri)</option>
                      <option value="custom_days">Selected days</option>
                    </select>
                  </div>

                  {recurrenceType !== "once" && (
                    <div className="qb-field">
                      <label htmlFor="adv-end">Repeat until</label>
                      <input
                        id="adv-end"
                        type="date"
                        style={{ minHeight: 44 }}
                        value={endDate}
                        min={activeDate}
                        onChange={(e) => setEndDate(e.target.value)}
                      />
                    </div>
                  )}

                  {recurrenceType === "custom_days" && (
                    <div className="qb-actions" style={{ gridColumn: "1 / -1", flexWrap: "wrap" }}>
                      {[
                        [1, "Mon"],
                        [2, "Tue"],
                        [3, "Wed"],
                        [4, "Thu"],
                        [5, "Fri"],
                        [6, "Sat"],
                        [7, "Sun"],
                      ].map(([d, label]) => {
                        const active = recurrenceDays.includes(Number(d));
                        return (
                          <button
                            key={d}
                            type="button"
                            className={`qb-btn ${active ? "" : "ghost"}`}
                            style={{ minHeight: 44 }}
                            onClick={() =>
                              setRecurrenceDays((prev) =>
                                prev.includes(Number(d)) ? prev.filter((x) => x !== Number(d)) : [...prev, Number(d)]
                              )
                            }
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 6. Add to plan */}
            <div className="qb-actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <button
                type="submit"
                className="qb-btn"
                style={{ minHeight: 48 }}
                disabled={!selectedSubject || selectedSubject.available_count === 0}
              >
                <Plus size={18} aria-hidden="true" /> Add to plan
              </button>
              {rewardKind !== "none" && targetEnabled && (
                <button
                  type="button"
                  className="qb-btn ghost"
                  style={{ minHeight: 44 }}
                  onClick={() => setRewardKind("none")}
                >
                  Clear carried-over reward
                </button>
              )}
            </div>
          </form>

          {/* Draft Queue & Single Publish */}
          <section className="qb-card" aria-label="Draft plan queue">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.75rem" }}>
              <div>
                <h2 style={{ margin: 0 }}>Plan to schedule ({drafts.length})</h2>
                <span className="qb-muted qb-small">
                  {formatShortDate(activeDate, timezone)} · {totalDraftQuestions} questions · ~{estMinutes} min (estimate)
                  {maxCashMinor > 0 ? ` · Max promised: ${formatMoneyMinor(maxCashMinor, "GHS")}` : ""}
                  {noncashCount > 0 ? ` · ${noncashCount} gift/privilege reward${noncashCount === 1 ? "" : "s"}` : ""}
                </span>
              </div>
              <button
                type="button"
                className="qb-btn"
                style={{ minHeight: 48 }}
                disabled={!drafts.length || publishing}
                onClick={() => void publishAll()}
              >
                <Check size={18} aria-hidden="true" /> {publishing ? "Scheduling…" : "Schedule assignments"}
              </button>
            </div>

            {totalDraftQuestions > 100 && (
              <div className="qb-card" role="status" style={{ marginBottom: "0.75rem", background: "var(--amber-wash)", borderColor: "var(--amber-line)" }}>
                That&apos;s {totalDraftQuestions} questions for one day. Consider spreading subjects across two days so your child stays fresh.
              </div>
            )}

            {drafts.length === 0 ? (
              <div className="qb-empty">
                <strong>Your draft plan is empty</strong>
                Choose a subject above and tap Add to plan.
              </div>
            ) : (
              <div className="qb-list">
                {drafts.map((d) => (
                  <div key={d.draft_id} className="qb-row">
                    <div className="qb-row-main">
                      <strong>{d.subject_name}</strong>
                      <span>
                        {d.question_count} questions
                        {d.target_score_pct ? ` · Target ${d.target_score_pct}%` : ""}
                        {d.reward?.reward_type === "cash"
                          ? ` · Reward: ${formatMoneyMinor(d.reward.amount_minor ?? 0, d.reward.currency_code)}`
                          : d.reward?.reward_type === "noncash"
                          ? ` · Reward: ${d.reward.noncash_label}`
                          : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="qb-btn ghost"
                      style={{ minHeight: 44, minWidth: 44 }}
                      aria-label={`Remove ${d.subject_name}`}
                      onClick={() => setDrafts((prev) => prev.filter((x) => x.draft_id !== d.draft_id))}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Existing Scheduled Calendar */}
          <section className="qb-card" aria-label="Scheduled assignments list">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.75rem" }}>
              <h2 style={{ margin: 0 }}>Scheduled assignments</h2>
              <div className="qb-actions">
                {(["upcoming", "completed", "missed"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`qb-btn ${calendarTab === tab ? "" : "ghost"}`}
                    style={{ minHeight: 44, textTransform: "capitalize" }}
                    onClick={() => setCalendarTab(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {filteredPublished.length === 0 ? (
              <div className="qb-empty">
                <strong>No {calendarTab} assignments</strong>
                Scheduled items will appear here.
              </div>
            ) : (
              <div className="qb-list">
                {filteredPublished.map((sa) => {
                  const alloc = sa.scheduled_assignment_allocations?.[0];
                  return (
                    <div key={sa.id} className="qb-row">
                      <div className="qb-row-main">
                        <strong>
                          {sa.subject_name} · {formatShortDate(sa.local_date, sa.timezone)}
                        </strong>
                        <span>
                          {sa.question_count} questions
                          {sa.target_score_pct ? ` · Target ${sa.target_score_pct}%` : ""}
                          {alloc?.status === "completed"
                            ? ` · Completed (${alloc.first_score_pct ?? 0}%)`
                            : ` · ${sa.status}`}
                        </span>
                      </div>
                      {alloc?.status !== "completed" && sa.status !== "cancelled" && (
                        <div className="qb-actions">
                          {sa.status === "published" ? (
                            <button
                              type="button"
                              className="qb-btn ghost"
                              style={{ minHeight: 44 }}
                              onClick={async () => {
                                await manageScheduledAssignment("pause", sa.id, "occurrence");
                                if (userId) await refreshAll(userId);
                              }}
                            >
                              Pause
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="qb-btn ghost"
                              style={{ minHeight: 44 }}
                              onClick={async () => {
                                await manageScheduledAssignment("resume", sa.id, "occurrence");
                                if (userId) await refreshAll(userId);
                              }}
                            >
                              Resume
                            </button>
                          )}
                          <button
                            type="button"
                            className="qb-btn ghost"
                            style={{ minHeight: 44 }}
                            onClick={async () => {
                              await manageScheduledAssignment("cancel", sa.id, "occurrence");
                              if (userId) await refreshAll(userId);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
