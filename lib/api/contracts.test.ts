import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  const result: { data: unknown[]; error: unknown; count: number } = { data: [], error: null, count: 0 };
  const query: any = { then: (resolve: any) => Promise.resolve(result).then(resolve) };
  for (const name of ["select", "insert", "update", "eq", "in", "is", "or", "order", "range", "limit", "single", "ilike"]) query[name] = vi.fn(() => query);
  return { query, result, rpc: vi.fn(async () => ({ data: {}, error: null })), from: vi.fn(() => query) };
});
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => mock }));
import { countActiveLearnersByClass, createClass, publishAssignment, listGradebook, listTeacherClasses, listIndicatorLearners } from "./teacher";
import { joinClass } from "./student";
import { listCurriculumNodes, getQuestionAvailability } from "./curriculum";
import { startAttempt, getAttempt, saveResponse, saveResponsesBatch, submitAttempt, getResult, getAttemptReview, getMyResults, savePracticeResponse } from "./assessment";

beforeEach(() => { vi.clearAllMocks(); mock.result.data = []; mock.result.error = null; mock.result.count = 0; });
describe("accepted learning-loop API contracts", () => {
  it("creates a class through the existing RLS table", async () => { await createClass({ class_name: "Test", teacher_user_id: "teacher" }); expect(mock.from).toHaveBeenCalledWith("classes"); expect(mock.query.insert).toHaveBeenCalledWith({ class_name: "Test", teacher_user_id: "teacher" }); });
  it("normalizes class joining through its RPC", async () => { await joinClass(" qb123 "); expect(mock.rpc).toHaveBeenCalledWith("qb_join_class", { p_join_code: "QB123" }); });
  it("preserves scoped curriculum navigation", async () => { await listCurriculumNodes({ curriculumId: "c", parentId: "p", nodeType: "learning_indicator" }); expect(mock.query.eq).toHaveBeenCalledWith("curriculum_id", "c"); expect(mock.query.eq).toHaveBeenCalledWith("parent_id", "p"); });
  it("checks approved availability through its RPC", async () => { await getQuestionAvailability(["n"]); expect(mock.rpc).toHaveBeenCalledWith("qb_question_availability", expect.objectContaining({ p_curriculum_node_ids: ["n"] })); });
  it.each(["MANUAL", "AUTOMATIC"] as const)("preserves %s selection and targeted publication", async (selectionMode) => {
    await publishAssignment({ classId: "c", title: "t", description: "", curriculumNodeIds: ["n"], questionCount: 1, selectionMode, questionIds: selectionMode === "MANUAL" ? ["q"] : undefined, mode: "PRACTICE", attemptsAllowed: 1, timeLimitMinutes: 20, targetStudentIds: ["a"] });
    expect(mock.rpc).toHaveBeenCalledWith("qb_publish_assignment", expect.objectContaining({ p_selection_mode: selectionMode, p_question_ids: selectionMode === "MANUAL" ? ["q"] : null, p_target_student_ids: ["a"], p_mode: "PRACTICE" }));
  });
  it("includes explicit nullable standalone attempt context", async () => { await startAttempt({ assessmentId: "a" }); expect(mock.rpc).toHaveBeenCalledWith("qb_start_attempt", expect.objectContaining({ p_assignment_id: null, p_class_id: null })); });
  it("resumes using the existing attempt RPC", async () => { await getAttempt("a"); expect(mock.rpc).toHaveBeenCalledWith("qb_get_attempt", { p_attempt_id: "a" }); });
  it("saves learner input without client correctness", async () => { await saveResponse({ attemptId: "a", questionId: "q", selectedAnswer: "B" }); expect(mock.rpc).toHaveBeenCalledWith("qb_save_response", { p_attempt_id: "a", p_question_id: "q", p_selected_answer: "B", p_selected_value: null, p_response_seconds: 0 }); });
  it("batches competition answers through one RPC", async () => { await saveResponsesBatch({ attemptId: "a", answers: [{ questionId: "q1", selectedAnswer: "A", responseSeconds: 4 }, { questionId: "q2", selectedValue: { value: 2 } }] }); expect(mock.rpc).toHaveBeenCalledWith("qb_save_responses_batch", { p_attempt_id: "a", p_answers: [{ question_id: "q1", selected_answer: "A", selected_value: null, response_seconds: 4 }, { question_id: "q2", selected_answer: null, selected_value: { value: 2 }, response_seconds: 0 }] }); });
  it.each(["PGRST202", "42883", "42501"])("saves one answer at a time when the batch function is unusable (%s)", async (code) => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { code, message: "batch unavailable" } } as never);
    const saved = await saveResponsesBatch({ attemptId: "a", answers: [{ questionId: "q1", selectedAnswer: "A", responseSeconds: 4 }, { questionId: "q2", selectedValue: { value: 2 } }] });
    expect(saved.saved_count).toBe(2);
    expect(mock.rpc).toHaveBeenCalledWith("qb_save_response", { p_attempt_id: "a", p_question_id: "q1", p_selected_answer: "A", p_selected_value: null, p_response_seconds: 4 });
    expect(mock.rpc).toHaveBeenCalledWith("qb_save_response", { p_attempt_id: "a", p_question_id: "q2", p_selected_answer: null, p_selected_value: { value: 2 }, p_response_seconds: 0 });
  });
  it.each([{ code: "P0001", message: "QB_ATTEMPT_TIME_EXPIRED" }, { code: "P0001", message: "QB_RATE_LIMITED" }, { code: "", message: "TypeError: Failed to fetch" }])("does not fall back for a refusal or a lost connection ($message)", async (error) => {
    mock.rpc.mockResolvedValueOnce({ data: null, error } as never);
    await expect(saveResponsesBatch({ attemptId: "a", answers: [{ questionId: "q1", selectedAnswer: "A" }] })).rejects.toThrow();
    expect(mock.rpc).not.toHaveBeenCalledWith("qb_save_response", expect.anything());
  });
  it("keeps the answers queued when a fallback save fails too", async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "missing" } } as never).mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "broken" } } as never);
    await expect(saveResponsesBatch({ attemptId: "a", answers: [{ questionId: "q1", selectedAnswer: "A" }] })).rejects.toThrow();
  });
  it("uses server-authoritative completion", async () => { await submitAttempt("a"); expect(mock.rpc).toHaveBeenCalledWith("qb_complete_attempt", { p_attempt_id: "a", p_submission_reason: "student_submit" }); });
  it("uses separate result and post-submission review APIs", async () => { await getResult("a"); await getAttemptReview("a"); expect(mock.rpc).toHaveBeenCalledWith("qb_get_result", { p_attempt_id: "a" }); expect(mock.rpc).toHaveBeenCalledWith("qb_get_attempt_review", { p_attempt_id: "a" }); });
  it("bounds result history", async () => { await getMyResults(10); expect(mock.rpc).toHaveBeenCalledWith("qb_my_results", { p_limit: 10 }); });
  it("uses a distinct practice feedback path", async () => { await savePracticeResponse({ attemptId: "a", questionId: "q", selectedAnswer: "A" }); expect(mock.rpc).toHaveBeenCalledWith("qb_save_practice_response", expect.objectContaining({ p_attempt_id: "a", p_question_id: "q" })); });
  it("scopes teacher class lookup to either ownership column", async () => { await listTeacherClasses("t"); expect(mock.query.or).toHaveBeenCalledWith("primary_teacher_id.eq.t,teacher_id.eq.t"); });
  it("counts only active learners per class, and asks nothing for no classes", async () => {
    expect(await countActiveLearnersByClass([])).toEqual({}); expect(mock.from).not.toHaveBeenCalled();
    await countActiveLearnersByClass(["c1", "c2"]); expect(mock.from).toHaveBeenCalledWith("classes"); expect(mock.query.in).toHaveBeenCalledWith("id", ["c1", "c2"]); expect(mock.query.eq).toHaveBeenCalledWith("class_memberships.status", "active");
  });
  it("does not fetch gradebook without authorized classes", async () => { await listGradebook("t"); expect(mock.from).not.toHaveBeenCalledWith("gradebook"); });
  it("returns explicit gradebook page metadata", async () => { mock.result.data = [{ id: "c1" }]; mock.result.count = 51; const result = await listGradebook("t", { page: 2 }); expect(result).toMatchObject({ total: 51, page: 2, pageSize: 50, hasMore: false }); expect(mock.query.select).toHaveBeenCalledWith("*", { count: "exact" }); expect(mock.query.range).toHaveBeenCalledWith(50, 99); });
  it("scopes learner drill-down to class and objective", async () => { await listIndicatorLearners("c", "n"); expect(mock.rpc).toHaveBeenCalledWith("qb_indicator_learners_page", { p_class_id: "c", p_node_id: "n", p_page: 1, p_limit: 25 }); });
});
