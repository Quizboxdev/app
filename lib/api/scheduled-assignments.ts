import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { userFacingError } from "@/lib/errors";
import type { LearningIntelligencePayload } from "@/lib/scheduled-assignments/metrics";

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabaseBrowserClient().rpc(fn, args);
  if (error) throw new Error(userFacingError(error));
  return data as T;
}

export type GuardianChild = {
  relationship_id: string;
  student_user_id: string;
  student_id: string;
  full_name: string;
  email: string;
  grade: string;
  grade_code: string;
  education_level: string | null;
  school_name: string | null;
  timezone: string;
  can_fund: boolean;
  can_view_progress: boolean;
  can_manage_account: boolean;
};

export type EligibleTopic = {
  id: string;
  title: string;
  available: number;
};

export type EligibleSubject = {
  subject_node_id: string;
  curriculum_id: string;
  subject_name: string;
  subject_code: string;
  available_count: number;
  topics: EligibleTopic[];
};

export type AssignmentTemplate = {
  id: string;
  is_system: boolean;
  package_key: string | null;
  name: string;
  description: string;
  question_count: number;
  target_score_pct: number | null;
  is_multi_subject: boolean;
  grade_codes: string[];
  config: Record<string, unknown>;
};

export type ScheduledDraftItem = {
  draft_id: string;
  student_user_ids: string[];
  class_id?: string | null;
  subject_node_id: string;
  subject_name: string;
  subject_code: string;
  question_count: number;
  title?: string;
  difficulty?: "mixed" | "easy" | "medium" | "hard";
  topic_node_ids?: string[];
  target_score_pct?: number | null;
  late_policy?: "allow_late" | "no_late_reward" | "block_late";
  reward?: {
    reward_type: "cash" | "noncash" | "points";
    currency_code?: string;
    amount_minor?: number;
    noncash_label?: string;
    min_score_pct: number;
    eligibility_policy?: "first_on_time" | "first_any" | "best_before_due";
  } | null;
};

export type PublishBatchPayload = {
  owner_role: "parent_guardian" | "teacher";
  title: string;
  timezone: string;
  idempotency_key: string;
  recurrence_type: "once" | "weekdays" | "custom_days";
  recurrence_days?: number[];
  start_date: string;
  end_date: string;
  items: Array<Omit<ScheduledDraftItem, "draft_id" | "subject_name" | "subject_code">>;
};

export type LearnerPlanItem = {
  allocation_id: string;
  scheduled_assignment_id: string;
  assessment_id: string;
  origin: "home" | "school";
  assigned_by_name: string;
  subject_code: string;
  subject_name: string;
  title: string;
  local_date: string;
  question_count: number;
  target_score_pct: number | null;
  late_policy: string;
  available_at: string;
  due_at: string;
  status: "scheduled" | "available" | "in_progress" | "completed" | "overdue" | "paused" | "cancelled";
  completed_at: string | null;
  completed_late: boolean;
  first_attempt_id: string | null;
  first_score_pct: number | null;
  first_correct: number | null;
  first_total: number | null;
  target_met: boolean | null;
  reward: {
    reward_type: "cash" | "noncash" | "points";
    currency_code: string;
    amount_minor: number;
    noncash_label: string | null;
    min_score_pct: number;
    ledger_status: string | null;
  } | null;
};

export type LearnerPlanResponse = {
  today: string;
  timezone: string;
  items: LearnerPlanItem[];
};

export type TeacherScheduledSummaryRow = {
  scheduled_assignment_id: string;
  title: string;
  subject_name: string;
  subject_code: string;
  class_id: string | null;
  local_date: string;
  due_at: string;
  question_count: number;
  target_score_pct: number | null;
  status: string;
  assigned_count: number;
  started_count: number;
  completed_count: number;
  on_time_count: number;
  avg_first_score: number | null;
  target_met_count: number;
};

export type TeacherAllocationResultRow = {
  allocation_id: string;
  scheduled_assignment_id: string;
  student_user_id: string;
  student_name: string;
  subject_name: string;
  title: string;
  local_date: string;
  due_at: string;
  status: string;
  completed_at: string | null;
  completed_late: boolean;
  first_score_pct: number | null;
  target_met: boolean | null;
};

export const listGuardianChildren = () => rpc<GuardianChild[]>("qb_guardian_children");

export const requestGuardianLink = (identifier: string, canFund = true, canViewProgress = true) =>
  rpc("qb_guardian_request_link", {
    p_identifier: identifier,
    p_can_fund: canFund,
    p_can_view_progress: canViewProgress,
  });

export const getEligibleSubjectsForLearner = (studentUserId: string) =>
  rpc<{ student_user_id: string; grade_code: string; subjects: EligibleSubject[] }>(
    "qb_eligible_subjects_for_learner",
    { p_student_user_id: studentUserId }
  );

export async function listAssignmentTemplates(): Promise<AssignmentTemplate[]> {
  const { data, error } = await getSupabaseBrowserClient()
    .from("assignment_templates")
    .select("*")
    .order("is_system", { ascending: false })
    .order("question_count", { ascending: true });
  if (error) throw new Error(userFacingError(error));
  return (data ?? []) as AssignmentTemplate[];
}

export const publishScheduledBatch = (payload: PublishBatchPayload) =>
  rpc<{ idempotent_replay: boolean; series_id: string; assignment_ids: string[]; allocations_created?: number }>(
    "qb_publish_scheduled_batch",
    { p_payload: payload }
  );

export async function listParentScheduledAssignments(ownerUserId: string) {
  const { data, error } = await getSupabaseBrowserClient()
    .from("scheduled_assignments")
    .select("*, scheduled_assignment_allocations(*)")
    .eq("owner_user_id", ownerUserId)
    .order("local_date", { ascending: false })
    .limit(100);
  if (error) throw new Error(userFacingError(error));
  return data ?? [];
}

export const manageScheduledAssignment = (
  action: "pause" | "resume" | "cancel",
  id: string,
  scope: "occurrence" | "series" = "occurrence"
) =>
  rpc<{ ok: boolean; updated: number }>("qb_manage_scheduled_assignment", {
    p_action: action,
    p_id: id,
    p_scope: scope,
  });

export const getLearnerLearningPlan = (timezone?: string) =>
  rpc<LearnerPlanResponse>("qb_learner_learning_plan", { p_timezone: timezone ?? null });

export const startScheduledAttempt = (allocationId: string) =>
  rpc<{ attempt_id: string }>("qb_start_scheduled_attempt", {
    p_allocation_id: allocationId,
    p_client_session_id: crypto.randomUUID(),
  });

export const finalizeScheduledAttempt = (attemptId: string) =>
  rpc<{
    scheduled: boolean;
    allocation_id?: string;
    completed_late?: boolean;
    target_met?: boolean | null;
    reward_earned?: boolean;
  }>("qb_finalize_scheduled_attempt", { p_attempt_id: attemptId });

export const recordLearningHeartbeat = (args: {
  sessionId: string | null;
  attemptId?: string | null;
  allocationId?: string | null;
  subjectCode?: string | null;
  dedupKey: string;
  activeSeconds: number;
  ended?: boolean;
}) =>
  rpc<{ session_id: string; recorded_seconds: number }>("qb_record_learning_heartbeat", {
    p_session_id: args.sessionId,
    p_attempt_id: args.attemptId ?? null,
    p_allocation_id: args.allocationId ?? null,
    p_subject_code: args.subjectCode ?? null,
    p_dedup_key: args.dedupKey,
    p_active_seconds: args.activeSeconds,
    p_ended: args.ended ?? false,
  });

export const decideReward = (
  ledgerId: string,
  action: "approve" | "fulfil" | "approve_and_fulfil" | "void",
  reason?: string
) =>
  rpc("qb_reward_decide", {
    p_ledger_id: ledgerId,
    p_action: action,
    p_reason: reason ?? null,
  });

export const upsertLearningGoal = (args: {
  studentUserId: string;
  goalType: "daily_minutes" | "weekly_minutes" | "daily_assignments" | "weekly_assignments";
  targetValue: number;
  activeDays?: number[];
  timezone?: string;
}) =>
  rpc("qb_upsert_learning_goal", {
    p_student_user_id: args.studentUserId,
    p_goal_type: args.goalType,
    p_target_value: args.targetValue,
    p_active_days: args.activeDays ?? [1, 2, 3, 4, 5],
    p_timezone: args.timezone ?? "Africa/Accra",
  });

export const getParentLearningIntelligence = (
  studentUserId: string,
  startDate: string,
  endDate: string,
  timezone = "Africa/Accra"
) =>
  rpc<LearningIntelligencePayload>("qb_parent_learning_intelligence", {
    p_student_user_id: studentUserId,
    p_start_date: startDate,
    p_end_date: endDate,
    p_timezone: timezone,
  });

export const getTeacherScheduledAnalytics = (classId?: string | null) =>
  rpc<{ assignments: TeacherScheduledSummaryRow[]; allocations: TeacherAllocationResultRow[] }>(
    "qb_teacher_scheduled_analytics",
    { p_class_id: classId ?? null }
  );
