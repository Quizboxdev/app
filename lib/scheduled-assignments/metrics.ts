// Single authoritative metric-definition layer for Scheduled Assignments,
// Parent Learning Intelligence, Teacher Analytics, and Weekly Reports.

export const METRIC_VERSION = "1.0.0";

export type SubjectStatus =
  | "Needs attention"
  | "Keep practising"
  | "Not enough data"
  | "Doing well"
  | "Not studied yet";

export type AllocationRecord = {
  allocation_id: string;
  scheduled_assignment_id: string;
  origin: "home" | "school";
  subject_code: string;
  subject_name: string;
  title: string;
  local_date: string;
  question_count: number;
  target_score_pct: number | null;
  status: string;
  available_at: string;
  due_at: string;
  completed_at: string | null;
  completed_late: boolean;
  first_score_pct: number | null;
  first_correct: number | null;
  first_total: number | null;
  target_met: boolean | null;
};

export type AttemptRecord = {
  attempt_id: string;
  assessment_id: string;
  scheduled_assignment_id: string | null;
  subject_code: string;
  subject_name: string;
  submitted_at: string;
  score: number;
  total_marks: number;
  percentage: number;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
  is_first_for_allocation: boolean;
  in_current_period: boolean;
};

export type TopicEvidenceRecord = {
  topic_id: string;
  topic_title: string;
  subject_code: string;
  correct: number;
  total: number;
  distinct_questions: number;
  last_practised_at: string;
};

export type ActiveIntervalRecord = {
  interval_start: string;
  interval_end: string;
  active_seconds: number;
  local_date: string;
  subject_code: string | null;
  origin: string;
};

export type RewardRuleSummary = {
  rule_id: string;
  scheduled_assignment_id: string;
  subject_name: string;
  local_date: string;
  reward_type: "cash" | "noncash" | "points";
  currency_code: string;
  amount_minor: number;
  noncash_label: string | null;
  min_score_pct: number;
};

export type RewardLedgerEntry = {
  ledger_id: string;
  scheduled_assignment_id: string;
  subject_name: string;
  title: string;
  reward_type: "cash" | "noncash" | "points";
  currency_code: string;
  amount_minor: number;
  noncash_label: string | null;
  status: "earned" | "approved" | "fulfilled" | "voided";
  earned_at: string;
  approved_at: string | null;
  fulfilled_at: string | null;
};

export type LearningGoalRecord = {
  id: string;
  goal_type: "daily_minutes" | "weekly_minutes" | "daily_assignments" | "weekly_assignments";
  target_value: number;
  active_days: number[];
  timezone: string;
};

export type LearningIntelligencePayload = {
  data_as_of: string;
  timezone: string;
  period: {
    start_date: string;
    end_date: string;
    prev_start_date: string;
    prev_end_date: string;
  };
  allocations: AllocationRecord[];
  attempts: AttemptRecord[];
  topics: TopicEvidenceRecord[];
  active_intervals: ActiveIntervalRecord[];
  rewards: {
    promised: RewardRuleSummary[];
    ledger: RewardLedgerEntry[];
  };
  goals: LearningGoalRecord[];
};

export function minCorrectRequired(questionCount: number, targetPct: number): number {
  if (questionCount <= 0 || targetPct <= 0) return 0;
  return Math.ceil((questionCount * targetPct) / 100);
}

export function qualifiesForTarget(correct: number, total: number, targetPct: number): boolean {
  if (total <= 0) return false;
  return correct * 100 >= total * targetPct;
}

export function formatMoneyMinor(minor: number, currency = "GHS"): string {
  const major = (minor / 100).toFixed(2);
  return `${currency} ${major}`;
}

export function formatShortDate(isoOrDate: string, timezone = "Africa/Accra"): string {
  const d = isoOrDate.length === 10 ? new Date(`${isoOrDate}T12:00:00Z`) : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  });
}

export function classifySubjectStatus(args: {
  scorePct: number | null;
  questionCount: number;
  attemptCount: number;
}): SubjectStatus {
  if (args.questionCount === 0 || args.attemptCount === 0 || args.scorePct === null) {
    return "Not studied yet";
  }
  if (args.questionCount < 10 || args.attemptCount < 2) {
    return "Not enough data";
  }
  if (args.scorePct >= 80) return "Doing well";
  if (args.scorePct >= 60) return "Keep practising";
  return "Needs attention";
}

const STATUS_PRIORITY: Record<SubjectStatus, number> = {
  "Needs attention": 0,
  "Keep practising": 1,
  "Not enough data": 2,
  "Doing well": 3,
  "Not studied yet": 4,
};

export type SubjectReportRow = {
  subjectCode: string;
  subjectName: string;
  scorePct: number | null;
  totalMarks: number;
  awardedMarks: number;
  attemptCount: number;
  questionsAttempted: number;
  status: SubjectStatus;
  latestActivityAt: string | null;
  topics: Array<{
    topicId: string;
    topicTitle: string;
    correct: number;
    total: number;
    distinctQuestions: number;
    scorePct: number;
    lastPractisedAt: string;
  }>;
};

export type Recommendation = {
  id: string;
  kind: "reschedule" | "weak_topic" | "under_practised" | "challenge";
  title: string;
  reason: string;
  actionLabel: string;
  subjectCode?: string;
  subjectName?: string;
  topicId?: string;
  suggestedCount: number;
};

export type ComputedLearningIntelligence = {
  metricVersion: string;
  dataAsOf: string;
  timezone: string;
  period: LearningIntelligencePayload["period"];
  assignments: {
    dueTotal: number;
    dueToDate: number;
    completedOnTime: number;
    completedLate: number;
    completedTotal: number;
    remainingActionable: number;
    futureScheduled: number;
    overdue: number;
    completionRatePct: number | null;
    onTimeRatePct: number | null;
  };
  performance: {
    questionsAttempted: number;
    correctCount: number;
    incorrectCount: number;
    skippedCount: number;
    firstAttemptAvgPct: number | null;
    priorPeriodAvgPct: number | null;
    improvementPts: number | null;
    targetAttainmentPct: number | null;
    targetMetCount: number;
    targetTotalCount: number;
    lastStudiedAt: string | null;
  };
  habits: {
    activeMinutes: number | null;
    telemetryAvailable: boolean;
    daysStudied: number;
    dailyMinutes: Array<{ date: string; minutes: number }>;
    goalTargetMinutes: number | null;
    goalAttainmentPct: number | null;
  };
  subjects: SubjectReportRow[];
  rewards: {
    currency: string;
    promisedCashMinor: number;
    earnedCashMinor: number;
    pendingCashMinor: number;
    fulfilledCashMinor: number;
    promisedNoncashCount: number;
    earnedNoncashCount: number;
    pendingNoncashCount: number;
    fulfilledNoncashCount: number;
  };
  recommendations: Recommendation[];
};

export function computeLearningIntelligence(
  payload: LearningIntelligencePayload,
  nowMs = Date.now(),
  eligibleSubjects: Array<{ subject_code: string; subject_name: string }> = []
): ComputedLearningIntelligence {
  const allocations = (payload.allocations ?? []).filter((a) => a.status !== "cancelled");

  let completedOnTime = 0;
  let completedLate = 0;
  let overdue = 0;
  let remainingActionable = 0;
  let futureScheduled = 0;
  let dueToDate = 0;
  let targetMetCount = 0;
  let targetTotalCount = 0;

  for (const a of allocations) {
    const availMs = Date.parse(a.available_at);
    const dueMs = Date.parse(a.due_at);
    if (a.status === "completed") {
      dueToDate += 1;
      if (a.completed_late) completedLate += 1;
      else completedOnTime += 1;
      if (a.target_score_pct !== null) {
        targetTotalCount += 1;
        if (a.target_met) targetMetCount += 1;
      }
    } else if (dueMs < nowMs) {
      dueToDate += 1;
      overdue += 1;
    } else if (availMs <= nowMs) {
      remainingActionable += 1;
    } else {
      futureScheduled += 1;
    }
  }

  const completedTotal = completedOnTime + completedLate;
  const completionRatePct = dueToDate > 0 ? Math.round((completedTotal / dueToDate) * 10000) / 100 : null;
  const onTimeRatePct = dueToDate > 0 ? Math.round((completedOnTime / dueToDate) * 10000) / 100 : null;
  const targetAttainmentPct =
    targetTotalCount > 0 ? Math.round((targetMetCount / targetTotalCount) * 10000) / 100 : null;

  // Attempts & pooled mark-weighted first-attempt average
  const currentAttempts = (payload.attempts ?? []).filter((a) => a.in_current_period);
  const priorAttempts = (payload.attempts ?? []).filter((a) => !a.in_current_period);

  const firstCurrent = currentAttempts.filter((a) => a.is_first_for_allocation);
  const firstPrior = priorAttempts.filter((a) => a.is_first_for_allocation);

  const pooledAvg = (list: AttemptRecord[]): number | null => {
    const totalMarks = list.reduce((s, a) => s + Number(a.total_marks || 0), 0);
    if (totalMarks <= 0) return null;
    const awarded = list.reduce((s, a) => s + Number(a.score || 0), 0);
    return Math.round((awarded / totalMarks) * 10000) / 100;
  };

  const firstAttemptAvgPct = pooledAvg(firstCurrent);
  const priorPeriodAvgPct = pooledAvg(firstPrior);
  const improvementPts =
    firstAttemptAvgPct !== null && priorPeriodAvgPct !== null && firstCurrent.length >= 2 && firstPrior.length >= 2
      ? Math.round((firstAttemptAvgPct - priorPeriodAvgPct) * 100) / 100
      : null;

  const correctCount = currentAttempts.reduce((s, a) => s + Number(a.correct_count || 0), 0);
  const incorrectCount = currentAttempts.reduce((s, a) => s + Number(a.incorrect_count || 0), 0);
  const skippedCount = currentAttempts.reduce((s, a) => s + Number(a.unanswered_count || 0), 0);
  const questionsAttempted = correctCount + incorrectCount;
  const lastStudiedAt = currentAttempts[0]?.submitted_at ?? payload.attempts?.[0]?.submitted_at ?? null;

  // Active time & habits
  const intervals = payload.active_intervals ?? [];
  const telemetryAvailable = intervals.length > 0;
  const totalSeconds = intervals.reduce((s, i) => s + Number(i.active_seconds || 0), 0);
  const activeMinutes = telemetryAvailable ? Math.round((totalSeconds / 60) * 10) / 10 : null;

  const byDate = new Map<string, number>();
  for (const iv of intervals) {
    byDate.set(iv.local_date, (byDate.get(iv.local_date) ?? 0) + Number(iv.active_seconds || 0));
  }
  const activeDatesWithThreshold = new Set(
    [...byDate.entries()].filter(([, secs]) => secs >= 60).map(([d]) => d)
  );
  for (const at of currentAttempts) {
    if (at.submitted_at) {
      activeDatesWithThreshold.add(at.submitted_at.slice(0, 10));
    }
  }
  const dailyMinutes = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, secs]) => ({ date, minutes: Math.round((secs / 60) * 10) / 10 }));

  const minuteGoal = (payload.goals ?? []).find(
    (g) => g.goal_type === "daily_minutes" || g.goal_type === "weekly_minutes"
  );
  const goalTargetMinutes = minuteGoal ? minuteGoal.target_value : null;
  const goalAttainmentPct =
    goalTargetMinutes && activeMinutes !== null
      ? Math.min(100, Math.round((activeMinutes / goalTargetMinutes) * 100))
      : null;

  // Subject report
  const subjMap = new Map<string, SubjectReportRow>();
  for (const es of eligibleSubjects) {
    subjMap.set(es.subject_code, {
      subjectCode: es.subject_code,
      subjectName: es.subject_name,
      scorePct: null,
      totalMarks: 0,
      awardedMarks: 0,
      attemptCount: 0,
      questionsAttempted: 0,
      status: "Not studied yet",
      latestActivityAt: null,
      topics: [],
    });
  }

  for (const at of firstCurrent) {
    const code = at.subject_code || "general";
    const row = subjMap.get(code) ?? {
      subjectCode: code,
      subjectName: at.subject_name || code,
      scorePct: null,
      totalMarks: 0,
      awardedMarks: 0,
      attemptCount: 0,
      questionsAttempted: 0,
      status: "Not studied yet" as SubjectStatus,
      latestActivityAt: null,
      topics: [],
    };
    row.totalMarks += Number(at.total_marks || 0);
    row.awardedMarks += Number(at.score || 0);
    row.attemptCount += 1;
    row.questionsAttempted += Number(at.correct_count || 0) + Number(at.incorrect_count || 0);
    if (!row.latestActivityAt || at.submitted_at > row.latestActivityAt) {
      row.latestActivityAt = at.submitted_at;
    }
    subjMap.set(code, row);
  }

  for (const t of payload.topics ?? []) {
    const row = subjMap.get(t.subject_code);
    if (row) {
      row.topics.push({
        topicId: t.topic_id,
        topicTitle: t.topic_title,
        correct: t.correct,
        total: t.total,
        distinctQuestions: t.distinct_questions,
        scorePct: t.total > 0 ? Math.round((t.correct / t.total) * 10000) / 100 : 0,
        lastPractisedAt: t.last_practised_at,
      });
    }
  }

  const subjects = [...subjMap.values()]
    .map((row) => {
      const scorePct = row.totalMarks > 0 ? Math.round((row.awardedMarks / row.totalMarks) * 10000) / 100 : null;
      return {
        ...row,
        scorePct,
        status: classifySubjectStatus({
          scorePct,
          questionCount: row.questionsAttempted,
          attemptCount: row.attemptCount,
        }),
        topics: row.topics.sort((a, b) => a.scorePct - b.scorePct),
      };
    })
    .sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);

  // Rewards (cash and noncash strictly separate)
  const promised = payload.rewards?.promised ?? [];
  const ledger = (payload.rewards?.ledger ?? []).filter((r) => r.status !== "voided");
  const currency = promised[0]?.currency_code ?? ledger[0]?.currency_code ?? "GHS";

  const promisedCashMinor = promised
    .filter((r) => r.reward_type === "cash")
    .reduce((s, r) => s + Number(r.amount_minor || 0), 0);
  const promisedNoncashCount = promised.filter((r) => r.reward_type !== "cash").length;

  const cashLedger = ledger.filter((r) => r.reward_type === "cash");
  const noncashLedger = ledger.filter((r) => r.reward_type !== "cash");

  const earnedCashMinor = cashLedger.reduce((s, r) => s + Number(r.amount_minor || 0), 0);
  const pendingCashMinor = cashLedger
    .filter((r) => r.status === "earned" || r.status === "approved")
    .reduce((s, r) => s + Number(r.amount_minor || 0), 0);
  const fulfilledCashMinor = cashLedger
    .filter((r) => r.status === "fulfilled")
    .reduce((s, r) => s + Number(r.amount_minor || 0), 0);

  const earnedNoncashCount = noncashLedger.length;
  const pendingNoncashCount = noncashLedger.filter((r) => r.status === "earned" || r.status === "approved").length;
  const fulfilledNoncashCount = noncashLedger.filter((r) => r.status === "fulfilled").length;

  // Deterministic recommendations (up to 3)
  const recommendations: Recommendation[] = [];
  if (overdue > 0) {
    const firstOverdue = allocations.find((a) => a.status !== "completed" && Date.parse(a.due_at) < nowMs);
    recommendations.push({
      id: "rec-overdue",
      kind: "reschedule",
      title: `${overdue} missed assignment${overdue === 1 ? "" : "s"} to catch up on`,
      reason: firstOverdue ? `${firstOverdue.subject_name} (${firstOverdue.title}) is past due.` : "Past-due work is waiting.",
      actionLabel: "Schedule catch-up",
      subjectCode: firstOverdue?.subject_code,
      subjectName: firstOverdue?.subject_name,
      suggestedCount: firstOverdue?.question_count ?? 10,
    });
  }

  for (const subj of subjects) {
    if (recommendations.length >= 3) break;
    if (subj.status === "Needs attention") {
      const weakTopic = subj.topics.find((t) => t.total >= 5 && t.scorePct < 60);
      recommendations.push({
        id: `rec-weak-${subj.subjectCode}`,
        kind: "weak_topic",
        title: weakTopic ? `Practise ${weakTopic.topicTitle}` : `Build confidence in ${subj.subjectName}`,
        reason: `${subj.awardedMarks} of ${subj.totalMarks} marks earned (${subj.scorePct}%) across ${subj.attemptCount} attempts.`,
        actionLabel: "Schedule 10 questions",
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        topicId: weakTopic?.topicId,
        suggestedCount: 10,
      });
    } else if (subj.status === "Not studied yet") {
      recommendations.push({
        id: `rec-new-${subj.subjectCode}`,
        kind: "under_practised",
        title: `Start ${subj.subjectName} practice`,
        reason: `No ${subj.subjectName} practice recorded in this period.`,
        actionLabel: "Schedule 10 questions",
        subjectCode: subj.subjectCode,
        subjectName: subj.subjectName,
        suggestedCount: 10,
      });
    }
  }

  return {
    metricVersion: METRIC_VERSION,
    dataAsOf: payload.data_as_of,
    timezone: payload.timezone,
    period: payload.period,
    assignments: {
      dueTotal: allocations.length,
      dueToDate,
      completedOnTime,
      completedLate,
      completedTotal,
      remainingActionable,
      futureScheduled,
      overdue,
      completionRatePct,
      onTimeRatePct,
    },
    performance: {
      questionsAttempted,
      correctCount,
      incorrectCount,
      skippedCount,
      firstAttemptAvgPct,
      priorPeriodAvgPct,
      improvementPts,
      targetAttainmentPct,
      targetMetCount,
      targetTotalCount,
      lastStudiedAt,
    },
    habits: {
      activeMinutes,
      telemetryAvailable,
      daysStudied: activeDatesWithThreshold.size,
      dailyMinutes,
      goalTargetMinutes,
      goalAttainmentPct,
    },
    subjects,
    rewards: {
      currency,
      promisedCashMinor,
      earnedCashMinor,
      pendingCashMinor,
      fulfilledCashMinor,
      promisedNoncashCount,
      earnedNoncashCount,
      pendingNoncashCount,
      fulfilledNoncashCount,
    },
    recommendations: recommendations.slice(0, 3),
  };
}
