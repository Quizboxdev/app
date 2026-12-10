import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { AttemptPayload } from "@/lib/types";
import type { AvailableAssessment, MyAttempt, StartedAttempt } from "@/lib/api/student-types";
import type { PracticeFeedback } from "@/lib/learning/feedback";
import { isNetworkFailure, userFacingError } from "@/lib/errors";
import { recordFailure } from "@/lib/api/operations";

function unwrapRpc<T>(data: T | null, error: unknown): T {
  if (error) throw new Error(userFacingError(error));
  if (data == null) throw new Error("EMPTY_RPC_RESPONSE");
  return data;
}

export async function listAvailableAssessments(): Promise<AvailableAssessment[]> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc(
    "qb_list_available_assessments"
  );

  if (error) throw new Error(userFacingError(error));
  return (data ?? []) as AvailableAssessment[];
}

export async function startAttempt(args: {
  assessmentId: string;
  assignmentId?: string | null;
  classId?: string | null;
}): Promise<StartedAttempt> {
  const supabase = getSupabaseBrowserClient();
  let assignmentId = args.assignmentId ?? null, classId = args.classId ?? null;
  // Assignment-backed assessments must be started with their assignment and class; the
  // server verifies the pair. Resolve them when the caller (e.g. the assessments list) has neither.
  if (!classId) {
    let query = supabase.from("assignments").select("id,class_id").eq("status", "published").limit(2);
    query = assignmentId ? query.eq("id", assignmentId) : query.eq("assessment_id", args.assessmentId);
    const { data: rows, error: lookupError } = await query;
    if (lookupError) throw new Error(userFacingError(lookupError));
    if (rows?.length === 1) { assignmentId = rows[0].id; classId = rows[0].class_id; }
  }

  const { data, error } = await supabase.rpc("qb_start_attempt", {
    p_assessment_id: args.assessmentId,
    p_assignment_id: assignmentId,
    p_class_id: classId,
    p_client_session_id: crypto.randomUUID(),
  });

  if (error) await recordFailure("ATTEMPT_START", error).catch(() => undefined);
  return unwrapRpc<StartedAttempt>(data, error);
}

export async function getAttempt(attemptId: string) {
  const supabase = getSupabaseBrowserClient();

  const { data, error } = await supabase.rpc("qb_get_attempt", {
    p_attempt_id: attemptId,
  });

  return unwrapRpc<AttemptPayload>(data, error);
}

export async function getAttemptMode(attemptId: string) {
  const { data, error } = await getSupabaseBrowserClient().rpc("qb_attempt_mode", { p_attempt_id: attemptId });
  return unwrapRpc<string>(data, error);
}

export async function savePracticeResponse(args: { attemptId: string; questionId: string; selectedAnswer?: string | null; selectedValue?: unknown }) {
  const { data, error } = await getSupabaseBrowserClient().rpc("qb_save_practice_response", {
    p_attempt_id: args.attemptId, p_question_id: args.questionId,
    p_selected_answer: args.selectedAnswer ?? null, p_selected_value: args.selectedValue ?? null,
  });
  return unwrapRpc<PracticeFeedback>(data, error);
}

// A failed answer save is reported to operations (audit UX-023), but never more than once every 30 seconds, and never for a lost connection (the report could not be sent anyway).
let lastSaveFailureLog = 0;
function logSaveFailure(error: unknown) {
  const text = String((error as { message?: unknown } | null)?.message ?? "");
  if (isNetworkFailure(text) || Date.now() - lastSaveFailureLog < 30_000) return;
  lastSaveFailureLog = Date.now();
  void recordFailure("ATTEMPT_SAVE", error).catch(() => undefined);   // harmless before the database migration is applied: the database refuses the name and the error is ignored
}

export async function saveResponse(args: {
  attemptId: string;
  questionId: string;
  selectedAnswer?: string | null;
  selectedValue?: unknown;
  responseSeconds?: number;
}) {
  const supabase = getSupabaseBrowserClient();

  const { data, error } = await supabase.rpc("qb_save_response", {
    p_attempt_id: args.attemptId,
    p_question_id: args.questionId,
    p_selected_answer: args.selectedAnswer ?? null,
    p_selected_value: args.selectedValue ?? null,
    p_response_seconds: args.responseSeconds ?? 0,
  });

  if (error) logSaveFailure(error);
  return unwrapRpc<unknown>(data, error);
}

export type BatchedResponse = {
  questionId: string;
  selectedAnswer?: string | null;
  selectedValue?: unknown;
  responseSeconds?: number;
};

// The batch function itself is unusable: not found by the API (PGRST202, PGRST203) or a fault in the database's own definitions or grants
// (SQLSTATE class 42, for example a missing function, column or permission). A refusal such as "time expired" and a lost connection are not this.
function batchSaveUnusable(error: unknown) {
  return /^(PGRST20[23]|42[0-9A-Z]{3})$/.test(String((error as { code?: unknown } | null)?.code ?? ""));
}

// Competition/assessment answer saves are batched to reduce request fan-out.
// Practice continues to use savePracticeResponse because it must return feedback
// for the answer being checked.
export async function saveResponsesBatch(args: { attemptId: string; answers: BatchedResponse[] }) {
  const { data, error } = await getSupabaseBrowserClient().rpc("qb_save_responses_batch", {
    p_attempt_id: args.attemptId,
    p_answers: args.answers.map((answer) => ({
      question_id: answer.questionId,
      selected_answer: answer.selectedAnswer ?? null,
      selected_value: answer.selectedValue ?? null,
      response_seconds: answer.responseSeconds ?? 0,
    })),
  });
  if (error) {
    logSaveFailure(error);
    // A database that does not have a working batch function must not cost a learner their answers: save them one at a time instead.
    if (batchSaveUnusable(error)) {
      for (const answer of args.answers) await saveResponse({ attemptId: args.attemptId, ...answer });
      return { status: "PASS", attempt_id: args.attemptId, saved_count: args.answers.length, saved_at: new Date().toISOString() };
    }
  }
  return unwrapRpc<{ status: string; attempt_id: string; saved_count: number; saved_at: string }>(data, error);
}

export async function submitAttempt(
  attemptId: string,
  reason: string = "student_submit"
) {
  const supabase = getSupabaseBrowserClient();

  const { data, error } = await supabase.rpc("qb_complete_attempt", {
    p_attempt_id: attemptId,
    p_submission_reason: reason,
  });

  if(error) await recordFailure("ATTEMPT_COMPLETION",error).catch(()=>undefined);
  const completed = unwrapRpc<unknown>(data, error);
  try { await supabase.rpc("qb_finalize_scheduled_attempt", { p_attempt_id: attemptId }); } catch { /* harmless if not a scheduled attempt */ }
  return completed;
}

export async function getAttemptLearningSummary(attemptId: string) {
  const supabase = getSupabaseBrowserClient();
  const [result, events, xp] = await Promise.all([
    getResult(attemptId),
    supabase.from("learning_events").select("is_correct,curriculum_node_id,curriculum_nodes(code,title)").eq("attempt_id", attemptId),
    supabase.from("xp_transactions").select("points,reason").eq("attempt_id", attemptId),
  ]);
  if (events.error) throw events.error;
  if (xp.error) throw xp.error;
  const byIndicator = new Map<string, { code: string; title: string; correct: number; total: number }>();
  for (const row of events.data ?? []) {
    const node = (Array.isArray(row.curriculum_nodes) ? row.curriculum_nodes[0] : row.curriculum_nodes) as { code?: string; title?: string } | null | undefined;
    const key = row.curriculum_node_id ?? "unmapped";
    const current = byIndicator.get(key) ?? { code: node?.code ?? "Unmapped", title: node?.title ?? "Unmapped curriculum", correct: 0, total: 0 };
    current.total += 1; if (row.is_correct) current.correct += 1; byIndicator.set(key, current);
  }
  return { result, indicators: [...byIndicator.values()].map((row) => ({ ...row, percentage: row.total ? row.correct / row.total * 100 : 0 })), xpEarned: (xp.data ?? []).reduce((sum, row) => sum + Number(row.points), 0) };
}

export async function getResult(attemptId: string) {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc("qb_get_result", {
    p_attempt_id: attemptId,
  });
  return unwrapRpc<any>(data, error);
}

export async function getAttemptReview(attemptId: string) {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc("qb_get_attempt_review", {
    p_attempt_id: attemptId,
  });
  return unwrapRpc<any>(data, error);
}

export async function getMyResults(limit = 50) {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc("qb_my_results", {
    p_limit: limit,
  });
  return unwrapRpc<any[]>(data, error);
}

export async function getMyResultsPage(page = 1) {
  const { data, error } = await getSupabaseBrowserClient().rpc("qb_my_results_page", { p_page: page, p_limit: 25 });
  return unwrapRpc<{ rows: any[]; total: number }>(data, error);
}

export async function getMyAttemptsPage(page = 1) {
  const { data, error } = await getSupabaseBrowserClient().rpc("qb_my_attempts_page", { p_page: page, p_limit: 25 });
  return unwrapRpc<{ rows: MyAttempt[]; total: number }>(data, error);
}
