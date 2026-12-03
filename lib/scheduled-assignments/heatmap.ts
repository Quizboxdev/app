import type { LearnerPlanItem } from "@/lib/api/scheduled-assignments";
import { DEFAULT_TIMEZONE, getHeatmapDateRange, localDateIso } from "@/lib/scheduled-assignments/timezone";

export type HeatmapIntensity = 0 | 1 | 2 | 3 | 4;

export interface HeatmapDayPoint {
  date: string;
  weekIndex: number;
  weekdayIndex: number; // 0 (Mon) .. 6 (Sun)
  completedCount: number;
  scheduledCount: number;
  avgScorePct: number | null;
  intensity: HeatmapIntensity;
}

export interface HeatmapSummary {
  weeks: number;
  startDate: string;
  endDate: string;
  days: HeatmapDayPoint[];
  activeDays: number;
  totalCompleted: number;
  currentStreakDays: number;
}

function toIntensity(completedCount: number, scheduledCount: number): HeatmapIntensity {
  if (completedCount >= 4) return 4;
  if (completedCount === 3) return 3;
  if (completedCount === 2) return 2;
  if (completedCount === 1) return 1;
  if (scheduledCount > 0) return 0;
  return 0;
}

export function buildLearningHeatmapData(
  items: LearnerPlanItem[],
  weeks = 8,
  timezone = DEFAULT_TIMEZONE
): HeatmapSummary {
  const { startDate, endDate, dates } = getHeatmapDateRange(weeks, timezone);
  const byDate = new Map<string, { completed: number; scheduled: number; scores: number[] }>();

  for (const item of items) {
    const key = item.completed_at ? item.completed_at.slice(0, 10) : item.local_date;
    if (!key) continue;
    const bucket = byDate.get(key) ?? { completed: 0, scheduled: 0, scores: [] };
    bucket.scheduled += 1;
    if (item.status === "completed") {
      bucket.completed += 1;
      if (item.first_score_pct !== null) bucket.scores.push(item.first_score_pct);
    }
    byDate.set(key, bucket);
  }

  const days: HeatmapDayPoint[] = dates.map((date, idx) => {
    const b = byDate.get(date);
    const completedCount = b?.completed ?? 0;
    const scheduledCount = b?.scheduled ?? 0;
    const avgScorePct =
      b && b.scores.length > 0
        ? Math.round(b.scores.reduce((s, v) => s + v, 0) / b.scores.length)
        : null;
    return {
      date,
      weekIndex: Math.floor(idx / 7),
      weekdayIndex: idx % 7,
      completedCount,
      scheduledCount,
      avgScorePct,
      intensity: toIntensity(completedCount, scheduledCount),
    };
  });

  const activeDays = days.filter((d) => d.completedCount > 0).length;
  const totalCompleted = days.reduce((s, d) => s + d.completedCount, 0);

  // Compute current streak ending today (or yesterday if today has 0 so far)
  const today = localDateIso(0, timezone);
  const todayIdx = days.findIndex((d) => d.date === today);
  let currentStreakDays = 0;
  if (todayIdx >= 0) {
    let cursor = days[todayIdx].completedCount > 0 ? todayIdx : todayIdx - 1;
    while (cursor >= 0 && days[cursor].completedCount > 0) {
      currentStreakDays += 1;
      cursor -= 1;
    }
  }

  return {
    weeks,
    startDate,
    endDate,
    days,
    activeDays,
    totalCompleted,
    currentStreakDays,
  };
}
