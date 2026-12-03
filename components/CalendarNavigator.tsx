"use client";

import { useMemo, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { ICON_SIZES } from "@/components/ui/QbPrimitives";
import { formatShortDate } from "@/lib/scheduled-assignments/metrics";
import {
  DEFAULT_TIMEZONE,
  formatMonthYear,
  getMonthCalendarDays,
  localDateIso,
} from "@/lib/scheduled-assignments/timezone";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export interface CalendarNavigatorProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (isoDate: string) => void;
  timezone?: string;
  minDate?: string;
  highlightedDates?: Set<string>;
}

export default function CalendarNavigator({
  id = "qb-calendar-nav",
  label = "Date",
  value,
  onChange,
  timezone = DEFAULT_TIMEZONE,
  minDate,
  highlightedDates,
}: CalendarNavigatorProps) {
  const initialYear = Number(value.slice(0, 4)) || new Date().getUTCFullYear();
  const initialMonth = (Number(value.slice(5, 7)) || new Date().getUTCMonth() + 1) - 1;

  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  const days = useMemo(
    () => getMonthCalendarDays(viewYear, viewMonth, timezone),
    [viewYear, viewMonth, timezone]
  );

  function shiftMonth(delta: number) {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1, 12, 0, 0));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  }

  function jumpToOffset(offsetDays: number) {
    const target = localDateIso(offsetDays, timezone);
    setViewYear(Number(target.slice(0, 4)));
    setViewMonth(Number(target.slice(5, 7)) - 1);
    onChange(target);
  }

  return (
    <div className="qb-field">
      <label htmlFor={id}>
        {label}: <strong>{formatShortDate(value, timezone)}</strong>
      </label>
      <div id={id} className="qb-calendar-nav" role="group" aria-label={`${label} calendar navigator`}>
        <div className="qb-calendar-nav-head">
          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
            <button
              type="button"
              className="qb-btn ghost"
              style={{ minHeight: 44, minWidth: 44, padding: "0.5rem" }}
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft size={ICON_SIZES.md} aria-hidden="true" />
            </button>
            <span style={{ fontWeight: 700, minWidth: "8.5rem", textAlign: "center" }} aria-live="polite">
              {formatMonthYear(viewYear, viewMonth)}
            </span>
            <button
              type="button"
              className="qb-btn ghost"
              style={{ minHeight: 44, minWidth: 44, padding: "0.5rem" }}
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight size={ICON_SIZES.md} aria-hidden="true" />
            </button>
          </div>

          <div className="qb-actions" style={{ gap: "0.375rem" }}>
            <button
              type="button"
              className="qb-btn secondary"
              style={{ minHeight: 44, padding: "0.4rem 0.75rem", fontSize: "0.8125rem" }}
              aria-label="Jump to today"
              onClick={() => jumpToOffset(0)}
            >
              <Calendar size={ICON_SIZES.sm} aria-hidden="true" /> Today
            </button>
            <button
              type="button"
              className="qb-btn ghost"
              style={{ minHeight: 44, padding: "0.4rem 0.75rem", fontSize: "0.8125rem" }}
              aria-label="Jump to tomorrow"
              onClick={() => jumpToOffset(1)}
            >
              Tomorrow
            </button>
            <button
              type="button"
              className="qb-btn ghost"
              style={{ minHeight: 44, padding: "0.4rem 0.75rem", fontSize: "0.8125rem" }}
              aria-label="Jump to next week"
              onClick={() => jumpToOffset(7)}
            >
              +7 days
            </button>
          </div>
        </div>

        <div className="qb-calendar-grid" role="grid" aria-label={formatMonthYear(viewYear, viewMonth)}>
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="qb-calendar-weekday" role="columnheader">
              {wd}
            </div>
          ))}
          {days.map((cell) => {
            const isSelected = cell.iso === value;
            const isDisabled = Boolean(minDate && cell.iso < minDate);
            const hasEvent = highlightedDates?.has(cell.iso) ?? false;
            return (
              <button
                key={cell.iso}
                type="button"
                role="gridcell"
                disabled={isDisabled}
                aria-label={`${formatShortDate(cell.iso, timezone)}${cell.isToday ? ", today" : ""}${hasEvent ? ", has scheduled classwork" : ""}`}
                aria-selected={isSelected}
                aria-current={cell.isToday ? "date" : undefined}
                className={`qb-calendar-day ${cell.inMonth ? "" : "outside"} ${cell.isToday ? "today" : ""} ${isSelected ? "selected" : ""}`.trim()}
                onClick={() => {
                  if (!cell.inMonth) {
                    setViewYear(Number(cell.iso.slice(0, 4)));
                    setViewMonth(Number(cell.iso.slice(5, 7)) - 1);
                  }
                  onChange(cell.iso);
                }}
              >
                <span>{cell.day}</span>
                {hasEvent && (
                  <span
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      bottom: 4,
                      width: 5,
                      height: 5,
                      borderRadius: "50%",
                      background: isSelected ? "#ffffff" : "var(--qb-primary)",
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
