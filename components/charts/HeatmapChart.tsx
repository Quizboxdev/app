"use client";

import { useMemo } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { HeatmapIntensity, HeatmapSummary } from "@/lib/scheduled-assignments/heatmap";
import { formatShortDate } from "@/lib/scheduled-assignments/metrics";
import { DEFAULT_TIMEZONE } from "@/lib/scheduled-assignments/timezone";

const INTENSITY_COLOR: Record<HeatmapIntensity, string> = {
  0: "var(--qb-heatmap-0)",
  1: "var(--qb-heatmap-1)",
  2: "var(--qb-heatmap-2)",
  3: "var(--qb-heatmap-3)",
  4: "var(--qb-heatmap-4)",
};

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export interface HeatmapChartProps {
  summary: HeatmapSummary;
  timezone?: string;
}

export default function HeatmapChart({ summary, timezone = DEFAULT_TIMEZONE }: HeatmapChartProps) {
  const rows = useMemo(() => {
    return WEEKDAY_LABELS.map((label, weekdayIndex) => {
      const cells = summary.days
        .filter((d) => d.weekdayIndex === weekdayIndex)
        .map((d) => ({
          ...d,
          slot: 1,
          weekLabel: `W${d.weekIndex + 1}`,
        }));
      return { label, weekdayIndex, cells };
    });
  }, [summary.days]);

  return (
    <div
      className="qb-heatmap-wrap"
      role="region"
      aria-label={`${summary.weeks}-week learning activity heatmap: ${summary.activeDays} active days, ${summary.totalCompleted} completed assignments, ${summary.currentStreakDays} day streak`}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        {rows.map((row) => (
          <div
            key={row.label}
            style={{ display: "grid", gridTemplateColumns: "2.5rem minmax(0, 1fr)", alignItems: "center", gap: "0.5rem" }}
          >
            <span className="qb-muted qb-small" style={{ fontSize: "0.75rem", fontWeight: 600 }}>
              {row.label}
            </span>
            <div style={{ width: "100%", height: 22 }}>
              <ResponsiveContainer width="100%" height={22}>
                <BarChart data={row.cells} margin={{ top: 1, right: 2, bottom: 1, left: 2 }} barCategoryGap={3}>
                  <XAxis dataKey="weekLabel" hide />
                  <YAxis domain={[0, 1]} hide />
                  <Tooltip
                    cursor={{ fill: "transparent" }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0].payload as (typeof row.cells)[number];
                      return (
                        <div
                          style={{
                            background: "var(--qb-surface)",
                            border: "1px solid var(--qb-border)",
                            borderRadius: "0.5rem",
                            padding: "0.375rem 0.625rem",
                            fontSize: "0.75rem",
                            boxShadow: "var(--qb-shadow-sm)",
                          }}
                        >
                          <strong>{formatShortDate(pt.date, timezone)}</strong>
                          <div>
                            {pt.completedCount} completed
                            {pt.avgScorePct !== null ? ` · Avg ${pt.avgScorePct}%` : ""}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="slot" radius={[4, 4, 4, 4]} isAnimationActive={false}>
                    {row.cells.map((cell) => (
                      <Cell
                        key={cell.date}
                        fill={INTENSITY_COLOR[cell.intensity]}
                        stroke="var(--qb-border-light)"
                        strokeWidth={1}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div className="qb-small qb-muted">
          {summary.activeDays} active day{summary.activeDays === 1 ? "" : "s"} · {summary.totalCompleted} completed ·{" "}
          <strong>{summary.currentStreakDays}-day streak</strong>
        </div>
        <div className="qb-heatmap-legend" aria-hidden="true">
          <span>Less</span>
          {([0, 1, 2, 3, 4] as HeatmapIntensity[]).map((level) => (
            <span
              key={level}
              className="qb-heatmap-swatch"
              style={{ background: INTENSITY_COLOR[level] }}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </div>
  );
}
