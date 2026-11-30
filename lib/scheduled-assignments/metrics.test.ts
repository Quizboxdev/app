import { describe, expect, it } from "vitest";
import {
  classifySubjectStatus,
  computeLearningIntelligence,
  formatMoneyMinor,
  minCorrectRequired,
  qualifiesForTarget,
  type LearningIntelligencePayload,
} from "./metrics";

describe("Scheduled Assignments metric layer", () => {
  it("Q-04 & Q-05: computes exact qualifying thresholds without rounding errors", () => {
    expect(minCorrectRequired(20, 80)).toBe(16);
    expect(qualifiesForTarget(16, 20, 80)).toBe(true);
    expect(qualifiesForTarget(15, 20, 80)).toBe(false);

    // 2/3 = 66.67% displayed, must NOT qualify at 67%
    expect(qualifiesForTarget(2, 3, 67)).toBe(false);
    expect(minCorrectRequired(3, 67)).toBe(3);
  });

  it("AN-01 & AN-02: computes completion cohorts and pooled mark-weighted first-attempt average", () => {
    const now = Date.parse("2026-11-30T18:00:00Z");
    const payload: LearningIntelligencePayload = {
      data_as_of: "2026-11-30T18:00:00Z",
      timezone: "Africa/Accra",
      period: {
        start_date: "2026-11-24",
        end_date: "2026-11-30",
        prev_start_date: "2026-11-17",
        prev_end_date: "2026-11-23",
      },
      allocations: [
        {
          allocation_id: "a1",
          scheduled_assignment_id: "s1",
          origin: "home",
          subject_code: "MATH",
          subject_name: "Mathematics",
          title: "Math 1",
          local_date: "2026-11-25",
          question_count: 10,
          target_score_pct: 80,
          status: "completed",
          available_at: "2026-11-25T00:00:00Z",
          due_at: "2026-11-26T00:00:00Z",
          completed_at: "2026-11-25T15:00:00Z",
          completed_late: false,
          first_score_pct: 80,
          first_correct: 8,
          first_total: 10,
          target_met: true,
        },
        {
          allocation_id: "a2",
          scheduled_assignment_id: "s2",
          origin: "home",
          subject_code: "MATH",
          subject_name: "Mathematics",
          title: "Math 2",
          local_date: "2026-11-26",
          question_count: 20,
          target_score_pct: 80,
          status: "completed",
          available_at: "2026-11-26T00:00:00Z",
          due_at: "2026-11-27T00:00:00Z",
          completed_at: "2026-11-26T16:00:00Z",
          completed_late: false,
          first_score_pct: 75,
          first_correct: 15,
          first_total: 20,
          target_met: false,
        },
        {
          allocation_id: "a3",
          scheduled_assignment_id: "s3",
          origin: "school",
          subject_code: "SCI",
          subject_name: "Science",
          title: "Science 1",
          local_date: "2026-11-27",
          question_count: 10,
          target_score_pct: null,
          status: "completed",
          available_at: "2026-11-27T00:00:00Z",
          due_at: "2026-11-28T00:00:00Z",
          completed_at: "2026-11-29T10:00:00Z",
          completed_late: true,
          first_score_pct: 60,
          first_correct: 6,
          first_total: 10,
          target_met: null,
        },
        {
          allocation_id: "a4",
          scheduled_assignment_id: "s4",
          origin: "home",
          subject_code: "ENG",
          subject_name: "English",
          title: "English 1",
          local_date: "2026-11-28",
          question_count: 10,
          target_score_pct: 80,
          status: "available",
          available_at: "2026-11-28T00:00:00Z",
          due_at: "2026-11-29T00:00:00Z",
          completed_at: null,
          completed_late: false,
          first_score_pct: null,
          first_correct: null,
          first_total: null,
          target_met: null,
        },
      ],
      attempts: [
        {
          attempt_id: "at1",
          assessment_id: "as1",
          scheduled_assignment_id: "s1",
          subject_code: "MATH",
          subject_name: "Mathematics",
          submitted_at: "2026-11-25T15:00:00Z",
          score: 8,
          total_marks: 10,
          percentage: 80,
          correct_count: 8,
          incorrect_count: 2,
          unanswered_count: 0,
          is_first_for_allocation: true,
          in_current_period: true,
        },
        {
          attempt_id: "at2",
          assessment_id: "as2",
          scheduled_assignment_id: "s2",
          subject_code: "MATH",
          subject_name: "Mathematics",
          submitted_at: "2026-11-26T16:00:00Z",
          score: 15,
          total_marks: 20,
          percentage: 75,
          correct_count: 15,
          incorrect_count: 5,
          unanswered_count: 0,
          is_first_for_allocation: true,
          in_current_period: true,
        },
      ],
      topics: [],
      active_intervals: [],
      rewards: {
        promised: [
          {
            rule_id: "r1",
            scheduled_assignment_id: "s1",
            subject_name: "Mathematics",
            local_date: "2026-11-25",
            reward_type: "cash",
            currency_code: "GHS",
            amount_minor: 500,
            noncash_label: null,
            min_score_pct: 80,
          },
          {
            rule_id: "r2",
            scheduled_assignment_id: "s2",
            subject_name: "Mathematics",
            local_date: "2026-11-26",
            reward_type: "noncash",
            currency_code: "GHS",
            amount_minor: 0,
            noncash_label: "Extra playtime",
            min_score_pct: 80,
          },
        ],
        ledger: [
          {
            ledger_id: "l1",
            scheduled_assignment_id: "s1",
            subject_name: "Mathematics",
            title: "Math 1",
            reward_type: "cash",
            currency_code: "GHS",
            amount_minor: 500,
            noncash_label: null,
            status: "earned",
            earned_at: "2026-11-25T15:00:00Z",
            approved_at: null,
            fulfilled_at: null,
          },
        ],
      },
      goals: [],
    };

    const res = computeLearningIntelligence(payload, now);
    expect(res.assignments.dueTotal).toBe(4);
    expect(res.assignments.completedOnTime).toBe(2);
    expect(res.assignments.completedLate).toBe(1);
    expect(res.assignments.overdue).toBe(1);
    expect(res.assignments.completionRatePct).toBe(75);
    expect(res.assignments.onTimeRatePct).toBe(50);

    // Pooled: (8 + 15) / (10 + 20) = 23 / 30 = 76.67%
    expect(res.performance.firstAttemptAvgPct).toBe(76.67);
    // Legacy activity without telemetry -> null, NOT zero (AN-06)
    expect(res.habits.telemetryAvailable).toBe(false);
    expect(res.habits.activeMinutes).toBeNull();
    // Cash and noncash kept separate (RW-05)
    expect(res.rewards.promisedCashMinor).toBe(500);
    expect(res.rewards.promisedNoncashCount).toBe(1);
    expect(res.rewards.earnedCashMinor).toBe(500);
    expect(res.rewards.pendingCashMinor).toBe(500);
    expect(formatMoneyMinor(res.rewards.earnedCashMinor, "GHS")).toBe("GHS 5.00");
  });

  it("AN-04 & AN-12: classifies subject status honestly based on evidence", () => {
    expect(classifySubjectStatus({ scorePct: null, questionCount: 0, attemptCount: 0 })).toBe("Not studied yet");
    expect(classifySubjectStatus({ scorePct: 90, questionCount: 5, attemptCount: 1 })).toBe("Not enough data");
    expect(classifySubjectStatus({ scorePct: 82, questionCount: 20, attemptCount: 2 })).toBe("Doing well");
    expect(classifySubjectStatus({ scorePct: 68, questionCount: 20, attemptCount: 2 })).toBe("Keep practising");
    expect(classifySubjectStatus({ scorePct: 45, questionCount: 20, attemptCount: 2 })).toBe("Needs attention");
  });
});
