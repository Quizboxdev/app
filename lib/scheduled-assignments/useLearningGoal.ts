"use client";

import { useCallback, useEffect, useState } from "react";
import { upsertLearningGoal } from "@/lib/api/scheduled-assignments";
import { errorMessage } from "@/lib/errors";
import { DEFAULT_TIMEZONE } from "@/lib/scheduled-assignments/timezone";

export interface UseLearningGoalOptions {
  studentUserId: string | null;
  timezone?: string;
  initialMinutes?: number;
}

export interface UseLearningGoalResult {
  goalMinutes: number;
  setGoalMinutes: (minutes: number) => void;
  saving: boolean;
  savedNotice: string;
  error: string;
  saveGoal: (minutes?: number) => Promise<void>;
}

const STORAGE_KEY = "qb_student_daily_goal_minutes";

export function useLearningGoal({
  studentUserId,
  timezone = DEFAULT_TIMEZONE,
  initialMinutes = 20,
}: UseLearningGoalOptions): UseLearningGoalResult {
  const [goalMinutes, setGoalMinutesState] = useState<number>(initialMinutes);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 180) {
          setGoalMinutesState(parsed);
        }
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  const setGoalMinutes = useCallback((minutes: number) => {
    const clamped = Math.max(5, Math.min(180, Math.round(minutes || 20)));
    setGoalMinutesState(clamped);
    setSavedNotice("");
    setError("");
  }, []);

  const saveGoal = useCallback(
    async (overrideMinutes?: number) => {
      const targetValue = Math.max(
        5,
        Math.min(180, Math.round(overrideMinutes ?? goalMinutes))
      );
      setSaving(true);
      setError("");
      setSavedNotice("");
      try {
        window.localStorage.setItem(STORAGE_KEY, String(targetValue));
        if (studentUserId) {
          await upsertLearningGoal({
            studentUserId,
            goalType: "daily_minutes",
            targetValue,
            timezone,
          });
        }
        setGoalMinutesState(targetValue);
        setSavedNotice(`Daily goal saved (${targetValue} min/day).`);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setSaving(false);
      }
    },
    [goalMinutes, studentUserId, timezone]
  );

  return {
    goalMinutes,
    setGoalMinutes,
    saving,
    savedNotice,
    error,
    saveGoal,
  };
}
