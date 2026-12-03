import { describe, expect, it } from "vitest";
import { buildLearningHeatmapData } from "@/lib/scheduled-assignments/heatmap";
import {
  addDaysIso,
  getHeatmapDateRange,
  getMonthCalendarDays,
  getPeriodBounds,
  localDateIso,
} from "@/lib/scheduled-assignments/timezone";
import type { LearnerPlanItem } from "@/lib/api/scheduled-assignments";

describe("timezone and calendar helpers", () => {
  it("computes valid ISO dates and reverses inverted custom period bounds", () => {
    const today = localDateIso(0, "Africa/Accra");
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(addDaysIso("2026-12-01", 3)).toBe("2026-12-04");

    const custom = getPeriodBounds("custom", "Africa/Accra", "2026-12-10", "2026-12-02");
    expect(custom).toEqual({ start: "2026-12-02", end: "2026-12-10" });
  });

  it("generates a 42-cell Monday-start calendar grid", () => {
    const cells = getMonthCalendarDays(2026, 11, "Africa/Accra"); // Dec 2026
    expect(cells).toHaveLength(42);
    expect(cells.some((c) => c.iso === "2026-12-01" && c.inMonth)).toBe(true);
    expect(cells.some((c) => c.iso === "2026-12-31" && c.inMonth)).toBe(true);
  });

  it("builds an 8-week (56-day) heatmap summary with streak and counts", () => {
    const { dates } = getHeatmapDateRange(8, "Africa/Accra");
    expect(dates).toHaveLength(56);

    const today = localDateIso(0, "Africa/Accra");
    const yesterday = addDaysIso(today, -1);

    const sampleItems: LearnerPlanItem[] = [
      {
        allocation_id: "a1",
        scheduled_assignment_id: "s1",
        assessment_id: "as1",
        origin: "home",
        assigned_by_name: "Parent",
        subject_code: "math",
        subject_name: "Mathematics",
        title: "Practice",
        local_date: today,
        question_count: 10,
        target_score_pct: 80,
        late_policy: "allow_late",
        available_at: `${today}T06:00:00Z`,
        due_at: `${today}T23:59:59Z`,
        status: "completed",
        completed_at: `${today}T10:00:00Z`,
        completed_late: false,
        first_attempt_id: "att1",
        first_score_pct: 90,
        first_correct: 9,
        first_total: 10,
        target_met: true,
        reward: null,
      },
      {
        allocation_id: "a2",
        scheduled_assignment_id: "s2",
        assessment_id: "as2",
        origin: "school",
        assigned_by_name: "Teacher",
        subject_code: "eng",
        subject_name: "English",
        title: "Classwork",
        local_date: yesterday,
        question_count: 10,
        target_score_pct: 70,
        late_policy: "allow_late",
        available_at: `${yesterday}T06:00:00Z`,
        due_at: `${yesterday}T23:59:59Z`,
        status: "completed",
        completed_at: `${yesterday}T14:00:00Z`,
        completed_late: false,
        first_attempt_id: "att2",
        first_score_pct: 80,
        first_correct: 8,
        first_total: 10,
        target_met: true,
        reward: null,
      },
    ];

    const summary = buildLearningHeatmapData(sampleItems, 8, "Africa/Accra");
    expect(summary.totalCompleted).toBe(2);
    expect(summary.activeDays).toBe(2);
    expect(summary.currentStreakDays).toBeGreaterThanOrEqual(2);
  });
});
