"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import QuestionRenderer from "@/components/QuestionRenderer";
import AnswerInput, { AnswerState } from "@/components/AnswerInput";
import {
  getAttempt,
  getAttemptMode,
  listAvailableAssessments,
  savePracticeResponse,
  saveResponse,
  saveResponsesBatch,
  submitAttempt,
} from "@/lib/api/assessment";
import type { AttemptPayload } from "@/lib/types";
import { canRevealPracticeFeedback, type PracticeFeedback } from "@/lib/learning/feedback";
import ReportQuestion from "@/components/ReportQuestion";
import { sanitizeLabel } from "@/lib/learning/labels";
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Clock } from "lucide-react";
import { createSaveQueue, type SaveQueueState } from "@/lib/assessment/save-queue";
import { unsavedAnswersStore } from "@/lib/assessment/unsaved-answers";
import { saveBeforeTimeout } from "@/lib/assessment/save-before-timeout";
import { deadlineFrom, secondsLeft } from "@/lib/assessment/deadline";
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from "@/lib/errors";
import { recordLearningHeartbeat } from "@/lib/api/scheduled-assignments";

// Option keys ("B", ["A","C"]) are shown with their option text where the question carries it.
function describeAnswer(question: AttemptPayload["questions"][number], raw: unknown): string {
  if (raw == null || raw === "") return "No answer";
  let keys: unknown[] = [raw];
  if (typeof raw === "string" && raw.trim().startsWith("[")) { try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) keys = parsed; } catch { /* keep raw text */ } }
  else if (Array.isArray(raw)) keys = raw;
  const q = question as any;
  return keys.map((key) => {
    const k = String(key);
    const text = q.options?.find((o: any) => o.option_key === k)?.content?.blocks?.map((b: any) => b.text ?? "").join(" ").trim() || q[`option_${k.toLowerCase()}`];
    return text && text !== k ? `${k}. ${text}` : k;
  }).join(", ");
}

export default function AttemptPage() {
  const params = useParams<{ id: string }>();
  const pathname = usePathname();
  const resultPath = `${pathname.startsWith('/competition/attempt/') ? '/competition' : '/student'}/results/${params.id}`;
  const router = useRouter();
  const [attempt, setAttempt] = useState<AttemptPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [index, setIndex] = useState(0);
  const [seconds, setSeconds] = useState(0);
  // Answers are saved through a queue that retries failed saves and clears its own warning (audit UX-011).
  const [queueState, setQueueState] = useState<SaveQueueState>({ saving: false, pending: new Set(), failed: new Set() });
  const saving = queueState.saving;
  const [error, setError] = useState("");
  const startTimes = useRef<Record<string, number>>({});
  const queueRef = useRef<ReturnType<typeof createSaveQueue<{ value: AnswerState; seconds: number }>> | null>(null);
  const submitting = useRef(false);
  const deadline = useRef(0);
  const [mode, setMode] = useState("ASSESSMENT");
  const [feedback, setFeedback] = useState<Record<string, PracticeFeedback>>({});
  const [confirming, setConfirming] = useState(false);
  const [submitConfirmation, setSubmitConfirmation] = useState(false);
  const [context, setContext] = useState("");

  useEffect(() => {
    const queue = createSaveQueue<{ value: AnswerState; seconds: number }>({
      save: async (questionId, { value, seconds }) => {
        await saveResponse({ attemptId: params.id, questionId, selectedAnswer: value.selectedAnswer ?? null, selectedValue: value.selectedValue ?? null, responseSeconds: seconds });
      },
      saveBatch: async (entries) => {
        await saveResponsesBatch({
          attemptId: params.id,
          answers: entries.map(([questionId, { value, seconds }]) => ({
            questionId,
            selectedAnswer: value.selectedAnswer ?? null,
            selectedValue: value.selectedValue ?? null,
            responseSeconds: seconds,
          })),
        });
      },
      onChange: setQueueState,
      // Answers waiting for the network are also kept in the browser, so a reload or a closed tab on a weak phone does not lose them.
      storage: unsavedAnswersStore<{ value: AnswerState; seconds: number }>(params.id),
      // A dropped connection or a passing server fault is retried; anything else (for example "attempt closed") will never save.
      isRetryable: (e) => e instanceof Error && (e.message === NETWORK_ERROR_MESSAGE || e.message === GENERIC_ERROR_MESSAGE),
      onReject: (_key, e) => setError(e instanceof Error ? e.message : GENERIC_ERROR_MESSAGE),
    });
    queueRef.current = queue;
    const backOnline = () => { void queue.retryNow(); };
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => { if (queue.hasUnsaved()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("online", backOnline);
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => { window.removeEventListener("online", backOnline); window.removeEventListener("beforeunload", warnBeforeLeaving); queue.dispose(); queueRef.current = null; };
  }, [params.id]);

  useEffect(() => {
    let sessionId: string | null = null;
    let lastInteraction = Date.now();
    const markActive = () => { lastInteraction = Date.now(); };
    window.addEventListener("pointerdown", markActive);
    window.addEventListener("keydown", markActive);
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastInteraction > 120_000) return;
      void recordLearningHeartbeat({
        sessionId,
        attemptId: params.id,
        dedupKey: `${params.id}:${Math.floor(Date.now() / 30_000)}`,
        activeSeconds: 30,
      }).then((res) => { sessionId = res.session_id; }).catch(() => undefined);
    }, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      if (sessionId) {
        void recordLearningHeartbeat({ sessionId, attemptId: params.id, dedupKey: `${params.id}:end`, activeSeconds: 0, ended: true }).catch(() => undefined);
      }
    };
  }, [params.id]);

  // The "not saved yet" warnings go away by themselves once every answer is saved.
  useEffect(() => {
    if (queueState.pending.size === 0 && queueState.failed.size === 0) setError((prev) => (/not saved yet/.test(prev) ? "" : prev));
  }, [queueState]);

  useEffect(() => {
    Promise.all([getAttempt(params.id), getAttemptMode(params.id)])
      .then(([payload, attemptMode]) => {
        setMode(attemptMode);
        setAttempt(payload);
        deadline.current = deadlineFrom(Number(payload.remaining_seconds ?? 0));
        setSeconds(secondsLeft(deadline.current));
        const saved: Record<string, AnswerState> = {};
        for (const response of payload.saved_responses ?? []) {
          saved[response.question_id] = {
            selectedAnswer: response.selected_answer ?? null,
            selectedValue: response.selected_value ?? null,
          };
        }
        // Answers that were still waiting to be saved when the page was last open are shown again and saved now.
        for (const [restoredId, restored] of queueRef.current?.snapshot() ?? []) saved[restoredId] = restored.value;
        void queueRef.current?.retryNow();
        setAnswers(saved);
        // Coming back to an unfinished attempt: open on the first question without an answer (or the last one when all are answered).
        const firstOpen = payload.questions.findIndex((q) => saved[q.question_id] === undefined);
        setIndex(firstOpen === -1 ? Math.max(0, payload.questions.length - 1) : firstOpen);
      })
      .catch((e) => setError(e.message));
  }, [params.id]);

  // Subject and grade come from the assessment the student can already list; assigned or competition attempts that are not listed simply show no context.
  useEffect(() => {
    if (!attempt?.assessment_id) return;
    let active = true;
    listAvailableAssessments().then((rows: any[]) => {
      const row = rows.find((r) => r.id === attempt.assessment_id);
      if (active && row) setContext([sanitizeLabel(row.subject_name ?? row.subject_code), row.grade].filter(Boolean).join(" · "));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [attempt?.assessment_id]);

  useEffect(() => {
    if (!attempt) return;
    // The clock is read from the deadline on every tick and when the student comes back to the tab, so time spent away is never given back.
    const tick = () => setSeconds(secondsLeft(deadline.current));
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", tick); window.removeEventListener("pageshow", tick); };
  }, [attempt]);

  // The database refuses answers once the time is up, so anything waiting for its next retry is sent shortly before the end.
  useEffect(() => {
    if (attempt && seconds === 5) void queueRef.current?.retryNow();
  }, [attempt, seconds]);

  useEffect(() => {
    if (attempt && seconds === 0 && !submitting.current) {
      submitting.current = true;
      // Answers still waiting are sent first. The wait is limited, so a dead connection cannot hold back the submission.
      saveBeforeTimeout(() => queueRef.current?.flush() ?? Promise.resolve(true))
        .then(() => submitAttempt(params.id, "time_expired"))
        .then(() => router.replace(resultPath))
        .catch((e) => { submitting.current = false; setError(e.message); });
    }
  }, [attempt, seconds, params.id, router, resultPath]);

  const question = attempt?.questions[index];
  const questionId = question?.question_id;

  useEffect(() => {
    if (questionId) {
      startTimes.current[questionId] = Date.now();
    }
  }, [questionId]);

  function answer(value: AnswerState) {
    if (!question) return;
    setAnswers((prev) => ({ ...prev, [question.question_id]: value }));
    setFeedback((prev) => { const next = { ...prev }; delete next[question.question_id]; return next; });
    const started = startTimes.current[question.question_id] ?? Date.now();
    const seconds = Math.max(0, Math.round((Date.now() - started) / 1000));
    // Practice feedback is returned by its own authoritative RPC when the
    // learner presses Check answer. Competition/assessment answers are safely
    // buffered and sent in bounded batches.
    if (mode !== "PRACTICE") queueRef.current?.enqueue(question.question_id, { value, seconds });
  }

  async function submit() {
    if (submitting.current || saving || confirming) return;
    submitting.current = true;
    try {
      // Every answer must be saved first; if the connection is down they stay on this page and the student can submit again.
      if (!(await (queueRef.current?.flush() ?? Promise.resolve(true)))) {
        submitting.current = false;
        setError("Some answers are not saved yet, so the attempt was not submitted. Check your connection and press Submit again. Your answers are kept on this page.");
        return;
      }
      await submitAttempt(params.id);
      router.replace(resultPath);
    } catch (e: any) {
      submitting.current = false;
      setError(e.message);
    }
  }

  async function confirmAnswer() {
    if (!question || confirming || saving) return;
    setConfirming(true);
    const questionId = question.question_id;
    try {
      const value = answers[questionId] ?? {};
      const response = await savePracticeResponse({ attemptId: params.id, questionId, selectedAnswer: value.selectedAnswer, selectedValue: value.selectedValue });
      setFeedback((prev) => ({ ...prev, [questionId]: response }));
    } catch (reason: any) { setError(reason.message); }
    finally { setConfirming(false); }
  }

  if (error && !attempt) return <div className="qb-card qb-error" role="alert">{error}</div>;
  if (!attempt || !question) return <div className="qb-card qb-skeleton" aria-busy="true" aria-label="Loading questions" />;

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  const total = attempt.questions.length;
  const isAnswered = (id: string) => (answers[id]?.selectedAnswer != null && answers[id]?.selectedAnswer !== "") || answers[id]?.selectedValue != null;
  const answeredCount = attempt.questions.filter((q) => isAnswered(q.question_id)).length;
  const practice = mode === "PRACTICE";
  const current = answers[question.question_id] ?? {};
  const shown = canRevealPracticeFeedback(mode, question.question_id, feedback[question.question_id]) ? feedback[question.question_id] : null;
  const last = index === total - 1;

  return (
    <div className="qb-player">
      <h1 className="qb-sr-only">{practice ? "Practice session" : "Assessment"}</h1>
      <div className="qb-player-bar">
        <div className="qb-player-meta">
          <div className="qb-player-title">
            <strong>{practice ? "Practice" : "Assessment"}</strong>
            {context && <span className="qb-small qb-player-context">{context}</span>}
            <span className="qb-muted qb-small">Question {index + 1} of {total}{question.marks ? ` · ${question.marks} mark${Number(question.marks) === 1 ? "" : "s"}` : ""}{saving ? " · Saving…" : ""}</span>
          </div>
          <div className="qb-actions">
            {attempt.expires_at && <span className={`qb-pill ${seconds < 60 ? "danger" : "neutral"}`} role="timer" aria-label={`Time remaining ${mm}:${ss}`}><Clock size={13} aria-hidden="true" />{mm}:{ss}</span>}
            <ReportQuestion questionId={question.question_id} />
          </div>
        </div>
        <div className="qb-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answeredCount} aria-label="Questions answered"><div className="qb-progress-fill" style={{ width: `${(answeredCount / total) * 100}%` }} /></div>
      </div>

      {error && <div className="qb-card qb-error" role="alert">{error}</div>}
      {queueState.failed.size > 0 && <div className="qb-card" role="status" style={{ background: "var(--amber-wash)", borderColor: "var(--amber-line)", color: "var(--amber-text)" }}>
        <p style={{ margin: "0 0 8px" }}>Some answers are not saved yet (question {attempt.questions.map((q, i) => (queueState.failed.has(q.question_id) ? i + 1 : 0)).filter(Boolean).join(", ")}). Your choices are kept and we keep trying.</p>
        <button type="button" className="qb-btn secondary" onClick={() => { void queueRef.current?.retryNow(); }}>Try now</button>
      </div>}

      <section className="qb-player-card" aria-label={`Question ${index + 1}`}>
        <QuestionRenderer question={question} />
        <AnswerInput question={question} value={current} onChange={answer} />

        {practice && !shown && <button className="qb-btn" disabled={saving || confirming || !isAnswered(question.question_id)} onClick={confirmAnswer}>{confirming ? "Checking…" : "Check answer"}</button>}
        {shown && <div role="status" className={`qb-feedback ${shown.is_correct ? "correct" : "incorrect"}`}>
          <h3>{shown.is_correct ? <CircleCheck size={18} aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />} {shown.is_correct ? "Correct" : "Not quite"}</h3>
          <p><strong>Your answer:</strong> {describeAnswer(question, shown.selected_answer ?? (typeof shown.selected_value === "string" ? shown.selected_value : shown.selected_value != null ? JSON.stringify(shown.selected_value) : null))}</p>
          {!shown.is_correct && <p><strong>Correct answer:</strong> {describeAnswer(question, shown.correct_answer)}</p>}
          {shown.explanation && <p><strong>Why:</strong> {shown.explanation}</p>}
          {shown.hint && !shown.is_correct && <p><strong>Hint:</strong> {shown.hint}</p>}
          <div className="qb-actions" style={{ marginTop: 10 }}>
            {last ? <button className="qb-btn" onClick={() => setSubmitConfirmation(true)}><Check size={16} aria-hidden="true" />Finish practice</button>
              : <button className="qb-btn" onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}>Next question<ChevronRight size={16} aria-hidden="true" /></button>}
          </div>
        </div>}
      </section>

      <div className="qb-player-nav">
        <button className="qb-btn ghost" disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}><ChevronLeft size={16} aria-hidden="true" />Previous</button>
        {last
          ? <button className="qb-btn" onClick={() => setSubmitConfirmation(true)}><Check size={16} aria-hidden="true" />{practice ? "Finish practice" : "Submit"}</button>
          : <button className="qb-btn" onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}>{practice ? "Continue" : "Next"}<ChevronRight size={16} aria-hidden="true" /></button>}
      </div>

      {submitConfirmation && <div className="qb-confirm" role="dialog" aria-label="Confirm submission">
        <p>{answeredCount < total ? `You have answered ${answeredCount} of ${total} questions. Submit anyway?` : "Submit your answers now?"}</p>
        <div className="qb-actions">
          <button className="qb-btn" disabled={saving || confirming} onClick={submit}>Confirm submission</button>
          <button className="qb-btn secondary" onClick={() => setSubmitConfirmation(false)}>Keep working</button>
        </div>
      </div>}

      <nav className="qb-card" aria-label="Question navigator">
        <div className="qb-player-dots">
          {attempt.questions.map((q, i) => <button key={q.question_id} type="button" className={`qb-player-dot${isAnswered(q.question_id) ? " answered" : ""}${queueState.pending.has(q.question_id) ? " unsaved" : ""}`} aria-current={i === index ? "true" : undefined} aria-label={`Question ${i + 1}${isAnswered(q.question_id) ? ", answered" : ""}${queueState.pending.has(q.question_id) ? ", not saved yet" : ""}`} onClick={() => setIndex(i)}>{i + 1}</button>)}
        </div>
      </nav>
    </div>
  );
}
